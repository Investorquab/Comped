package sponsor

// Attack scripts. Each one plays an abuser against the default rulebook and
// checks the worst-case bound the ledger page promises.

import (
	"chain"
	"strings"
	"testing"

	comped "gno.land/p/g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5/comped/v0"
	"gno.land/p/nt/testutils/v0"
	"gno.land/p/nt/uassert/v0"
)

const testVoucherKey = "df4d12644c6bb0393425da0cb9cae97abda3cb90ad2dc527d02babe68d5e3132"

var sybilSigs = []string{
	"b8bf0336d13f1e9c46399fc7bc0e1ed07ce967ebfa19978bc4147b9a9ec7d10c55141aaedda95f76eb211b7a414a90e14c969b67ffae9b660bbff3bdb90e330a",
	"aa0724a3f06a11642cc6be991eccd06c5b3d89658d720dc6d856e2bf189a522b96aabd93e03acf9b1f0d338385717a17d63801176a512d50ae7ee9abbdde7f06",
	"b9fabbba087635295d07a11cabd49687b2d6ff8ad7708072fcfe21e334175c7d6480f30234cdd82223feac8fc5b7627a36c2a12cf85907cb12bba3a85328460e",
	"6caf32df915753352e6b500980dd151cea13420dfd29ee307328a929e0a3a37a136f6c8d64e1ea864f3c3ad031bdea1f04d05252ffc088349de4252f4187e906",
	"4adf46b700c20bcb35dbfdaf5e55493464050bf47233a83b59052d1591412d962dc21fbad416659da9db35e074eb490916ff84251a830b5bc3f8e30e970dc70a",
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
	for i := 0; i < 120; i++ {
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
	println("120 bot addresses: covered", covered, "spent", ledger.ProjectWindowSpend, "breaker limit", cfg.Breaker.MaxSpend)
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

