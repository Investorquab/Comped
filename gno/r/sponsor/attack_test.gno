package sponsor

// Attack scripts. Each one plays an abuser against the default rulebook and
// checks the worst-case bound the ledger page promises.

import (
	"chain"
	"strings"
	"testing"

	comped "gno.land/p/g1lgewvk845mr04qdegs72k28qksfwhefka4k26c/comped/v0"
	"gno.land/p/nt/testutils/v0"
	"gno.land/p/nt/uassert/v0"
)

const testVoucherKey = "df4d12644c6bb0393425da0cb9cae97abda3cb90ad2dc527d02babe68d5e3132"

// Signed with the ed25519 key from seed sha256("comped test voucher key, not
// secret") over VoucherMessage(this realm path, "github-4242",
// TestAddress("sybilN"), 2000000000). Re-sign if the realm path changes.
var sybilSigs = []string{
	"47feb7d31624f5ff5329d3d3af404b29f7552866c81735964d95c0c88fbc1448cfd9e67eae2ed640a6b00e47512565d3f6f3998a17e0a3fc0d7009d52ef8b902",
	"b4e5de40b34d9e85e81226282247b467acba5638bc207500ba381d9930dc638912896c5a3f2303fb84b49a2349342311fad8fe090796bbe6a40048e6fa69dd06",
	"27dc8ac8985fe78f41d2f91220144218bb2f5cd2b282a82105d0faa522552e3485bd485c438b3024f77e89c5bf5358f74fe648e1363dda355d9105597903fe0b",
	"e6614d6ac61281cf67ec6c097dd5efcf90508f528bc55a7f817b2594d9bac5e09472ab4d3a490936da5a14e6896a4223b3467d688abf707ce629171639f50803",
	"e4910192f5dfd8e6816a11c1c6b950d675085171155b143e0a662382680df2ddedb48327663f818f619f3af220111e489a855b2ba7b7b9a70f49d4433ab50306",
}

// fresh resets the realm to a funded, default state.
func fresh(t *testing.T) {
	if owner == "" {
		owner = testutils.TestAddress("owner")
	}
	operator = opAddr
	cfg = DefaultConfig()
	pendingCfg = nil
	pendingVPK = nil
	voucherPK = nil
	paused = false
	ledger = comped.NewLedger()
	testing.IssueCoins(selfAddr, chain.Coins{{"ugnot", 60_000_000}})
	testing.SkipHeights(1000)
}

func one() int64 { return tFee() + tDep }

// One address takes grants and never makes the call. Each unused grant
// expires into a strike; at MaxStrikes coverage stops for good.
func TestAttackGrantFarming(cur realm, t *testing.T) {
	fresh(t)
	farmer := testutils.TestAddress("farmer")
	before := bal(farmer)
	for i := 0; i < 10; i++ {
		testing.SetRealm(testing.NewUserRealm(opAddr))
		Grant(cross(cur), farmer, tavernBookPath, "Sign", tGas, tDep, 40, one(), "", 0, "")
		testing.SkipHeights(int64(cfg.GrantTTL.Seconds()/5) + 2) // let it expire unused
	}
	taken := bal(farmer) - before
	bound := cfg.WorstCaseUnused()
	if taken > bound {
		t.Fatalf("farmer took %d, bound %d", taken, bound)
	}
	if taken != int64(cfg.MaxStrikes)*one() {
		t.Fatalf("farmer took %d, expected exactly %d grants", taken, cfg.MaxStrikes)
	}
	if ledger.RefusalCount(comped.CodeStruckOut) == 0 {
		t.Fatal("no struck_out refusals recorded")
	}
	println("grant farming: took", taken, "ugnot over 10 tries; bound", bound)
}

// One person, five addresses, one voucher identity. Caps count per identity,
// so extra addresses buy nothing.
func TestAttackSybilVoucher(cur realm, t *testing.T) {
	fresh(t)
	testing.SetRealm(testing.NewUserRealm(owner))
	SetVoucherKey(cross(cur), testVoucherKey)
	testing.SetRealm(testing.NewUserRealm(owner))
	SetSwitch(cross(cur), "require_voucher", true)

	// grants: only one open at a time for the identity, whichever address asks
	got := 0
	for i := 0; i < 5; i++ {
		a := testutils.TestAddress("sybil" + itoa(int64(i)))
		testing.SetRealm(testing.NewUserRealm(opAddr))
		r := Grant(cross(cur), a, tavernBookPath, "Sign", tGas, tDep, 40, one(), "github-4242", 2_000_000_000, sybilSigs[i])
		if strings.HasPrefix(r, "ok") {
			got++
		}
	}
	if got != 1 {
		t.Fatalf("one identity got %d grants at once", got)
	}

	// co-sign: the identity's window budget and call count hold across addresses
	testing.SkipHeights(int64(cfg.GrantTTL.Seconds()/5) + 2)
	spentBefore := ledger.ProjectTotal
	for round := 0; round < 4; round++ {
		for i := 0; i < 5; i++ {
			a := testutils.TestAddress("sybil" + itoa(int64(i)))
			testing.SetRealm(testing.NewUserRealm(opAddr))
			Screen(cross(cur), a, tavernBookPath, "Sign", tGas, tDep, 40, 1, one(), "github-4242", 2_000_000_000, sybilSigs[i])
			if DryRunIdentity(a, "github-4242", 2_000_000_000, sybilSigs[i]) == "" {
				testing.SetRealm(testing.NewUserRealm(opAddr))
				Admit(cross(cur), a, tavernBookPath, "Sign", tGas, tDep, 40, 1, one(), "github-4242", 2_000_000_000, sybilSigs[i])
			}
			testing.SkipHeights(7) // past the 30 s cooldown
		}
	}
	spent := ledger.ProjectTotal - spentBefore
	st, _ := ledger.Identity("id:github-4242", now(), cfg.Window)
	if st.WindowSpend > cfg.IdentityWindowCap || st.WindowCalls > cfg.MaxCallsPerWindow {
		t.Fatalf("identity window: spend %d calls %d", st.WindowSpend, st.WindowCalls)
	}
	println("sybil, 5 addresses x 4 rounds: identity spent", spent, "in", st.WindowCalls, "calls; cap", cfg.IdentityWindowCap)
}

// Many fresh addresses with no voucher. The breaker and the project window
// cap bound the damage.
func TestAttackManyAddresses(cur realm, t *testing.T) {
	fresh(t)
	covered := 0
	for i := 0; i < 250; i++ {
		a := testutils.TestAddress("bot" + itoa(int64(i)))
		testing.SetRealm(testing.NewUserRealm(opAddr))
		if Screen(cross(cur), a, tavernBookPath, "Sign", tGas, tDep, 40, 1, one(), "", 0, "") == "ok" {
			testing.SetRealm(testing.NewUserRealm(opAddr))
			Admit(cross(cur), a, tavernBookPath, "Sign", tGas, tDep, 40, 1, one(), "", 0, "")
			covered++
		}
	}
	if ledger.ProjectWindowSpend > cfg.Breaker.MaxSpend || ledger.ProjectWindowSpend > cfg.ProjectWindowCap {
		t.Fatalf("spent %d in one hour", ledger.ProjectWindowSpend)
	}
	if ledger.RefusalCount(comped.CodeBreaker) == 0 {
		t.Fatal("breaker never refused")
	}
	println("250 bot addresses: covered", covered, "spent", ledger.ProjectWindowSpend, "breaker limit", cfg.Breaker.MaxSpend)
}

// A stolen operator key: it can spend only within the rules, never loosen
// them, never withdraw, and never unpause.
func TestAttackStolenOperator(cur realm, t *testing.T) {
	fresh(t)
	testing.SetRealm(testing.NewUserRealm(opAddr))
	uassert.AbortsContains(t, cur, "owner only", func() { Withdraw(cross(cur), 1) })
	uassert.AbortsContains(t, cur, "owner only", func() { SetLimit(cross(cur), "grant_cap", 0) })
	uassert.AbortsContains(t, cur, "owner only", func() { AllowCall(cross(cur), "gno.land/r/evil/x", "Y", 0, 0, 0) })
	uassert.AbortsContains(t, cur, "owner only", func() { SetVoucherKey(cross(cur), testVoucherKey) })
	uassert.AbortsContains(t, cur, "owner only", func() { SetOperator(cross(cur), opAddr) })
	uassert.AbortsContains(t, cur, "owner only", func() { Unpause(cross(cur)) })
	// inflating the amount to pocket the difference
	if r := Grant(cross(cur), opAddr, tavernBookPath, "Sign", tGas, tDep, 40, one()+50_000, "", 0, ""); r != "refused amount_not_exact" {
		t.Fatalf("inflated grant: %s", r)
	}
	// claiming a huge gas to raise the fee
	if r := Grant(cross(cur), opAddr, tavernBookPath, "Sign", 50_000_000, tDep, 40, 60_000+tDep, "", 0, ""); r != "refused gas_over_cap" {
		t.Fatalf("inflated gas: %s", r)
	}
}

