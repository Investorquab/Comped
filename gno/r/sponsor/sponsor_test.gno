package sponsor

import (
	"chain"
	"chain/banker"
	"strings"
	"testing"

	"gno.land/p/nt/testutils/v0"
	"gno.land/p/nt/uassert/v0"
)

var (
	opAddr  = testutils.TestAddress("operator")
	newbie  = testutils.TestAddress("newbie")
	newbie2 = testutils.TestAddress("newbie2")
	thief   = testutils.TestAddress("thief")
)

const (
	tGas = int64(3_100_000)
	tDep = int64(79_300)
)

func tFee() int64 { return (tGas / 1000) * 12 / 10 }

func bal(a address) int64 { return banker.NewReadonlyBanker().GetCoins(a).AmountOf("ugnot") }

// setup puts the realm in a known state: owner = the deployer, operator set,
// 50 GNOT budget, default rules.
func setup(cur realm, t *testing.T) address {
	t.Helper()
	if owner == "" {
		owner = testutils.TestAddress("owner")
		operator = owner
	}
	own := owner
	testing.SetRealm(testing.NewUserRealm(own))
	SetOperator(cross(cur), opAddr)
	testing.IssueCoins(selfAddr, chain.Coins{{"ugnot", 50_000_000}})
	return own
}

func grant(cur realm, user address) string {
	testing.SetRealm(testing.NewUserRealm(opAddr))
	return Grant(cross(cur), user, tavernBookPath, "Sign", tGas, tDep, 40, tFee()+tDep, "", 0, "")
}

func admit(cur realm, user address) {
	testing.SetRealm(testing.NewUserRealm(opAddr))
	Admit(cross(cur), user, tavernBookPath, "Sign", tGas, tDep, 40, 1, tFee()+tDep, "", 0, "")
}

func TestRealm(cur realm, t *testing.T) {
	own := setup(cur, t)

	// --- grant: exact amount sent, ledger updated
	before := bal(newbie)
	res := grant(cur, newbie)
	if !strings.HasPrefix(res, "ok ") {
		t.Fatalf("grant: %s", res)
	}
	if got := bal(newbie) - before; got != tFee()+tDep {
		t.Fatalf("newbie got %d, want %d", got, tFee()+tDep)
	}
	if !HasOpenGrant(newbie) {
		t.Fatal("grant not open")
	}

	// --- second grant while one is open: refused, nothing sent, recorded
	before = bal(newbie)
	if res := grant(cur, newbie); res != "refused grant_already_open" {
		t.Fatalf("second grant: %s", res)
	}
	if bal(newbie) != before {
		t.Fatal("refused grant moved money")
	}

	// --- only the operator can ask
	testing.SetRealm(testing.NewUserRealm(thief))
	uassert.AbortsContains(t, cur, "operator only", func() {
		Grant(cross(cur), thief, tavernBookPath, "Sign", tGas, tDep, 40, tFee()+tDep, "", 0, "")
	})

	// --- confirm only from an allowed realm
	testing.SetRealm(testing.NewUserRealm(thief))
	uassert.AbortsContains(t, cur, "only an allowed realm", func() { Confirm(cross(cur), newbie) })
	testing.SetRealm(testing.NewCodeRealm(tavernBookPath))
	Confirm(cross(cur), newbie)
	if HasOpenGrant(newbie) || ledger.Confirmed != 1 {
		t.Fatal("confirm did not close the grant")
	}

	// --- Fund: only a direct user call counts, never a call through a realm
	testing.SetRealm(testing.NewCodeRealm("gno.land/r/someone/else"))
	uassert.AbortsContains(t, cur, "call Fund directly", func() { Fund(cross(cur)) })

	// --- co-sign: the operator is paid back exactly
	testing.SkipHeights(10)
	opBefore := bal(opAddr)
	admit(cur, newbie2)
	if got := bal(opAddr) - opBefore; got != tFee()+tDep {
		t.Fatalf("operator repaid %d", got)
	}
	// --- co-sign refusal panics (the whole tx fails)
	testing.SetRealm(testing.NewUserRealm(opAddr))
	uassert.AbortsContains(t, cur, "call_not_allowed", func() {
		Admit(cross(cur), newbie2, tavernBookPath, "Drain", tGas, tDep, 40, 1, tFee()+tDep, "", 0, "")
	})
	// --- screen records a co-sign refusal without panicking
	testing.SetRealm(testing.NewUserRealm(opAddr))
	if r := Screen(cross(cur), newbie2, tavernBookPath, "Drain", tGas, tDep, 40, 1, tFee()+tDep, "", 0, ""); r != "refused call_not_allowed" {
		t.Fatalf("screen: %s", r)
	}

	// --- dry run writes nothing
	covered, refused := ledger.Covered, ledger.Refused
	if r := DryRun("cosign", newbie, tavernBookPath, "Sign", tGas, tDep, 40, 1, tFee()+tDep); !strings.HasPrefix(r, "covered") && !strings.HasPrefix(r, "refused cooldown") {
		t.Fatalf("dry run: %s", r)
	}
	if r := DryRun("grant", newbie, tavernBookPath, "Sign", tGas, tDep, 40, 1, 1_000_000); !strings.HasPrefix(r, "refused amount_not_exact") {
		t.Fatalf("dry run round sum: %s", r)
	}
	if ledger.Covered != covered || ledger.Refused != refused {
		t.Fatal("dry run wrote to the ledger")
	}

	// --- attest: operator only, needs an open grant
	testing.SkipHeights(20)
	grant(cur, thief)
	testing.SetRealm(testing.NewUserRealm(thief))
	uassert.AbortsContains(t, cur, "operator only", func() { Attest(cross(cur), thief, "ABCD") })
	testing.SetRealm(testing.NewUserRealm(opAddr))
	Attest(cross(cur), thief, "ABCD")
	if ledger.Attested != 1 {
		t.Fatal("attest not counted")
	}
	testing.SetRealm(testing.NewUserRealm(opAddr))
	uassert.AbortsContains(t, cur, "no open grant", func() { Attest(cross(cur), thief, "ABCD") })

	// --- owner controls
	testing.SetRealm(testing.NewUserRealm(thief))
	uassert.AbortsContains(t, cur, "owner only", func() { Withdraw(cross(cur), 1) })
	uassert.AbortsContains(t, cur, "owner only", func() { SetLimit(cross(cur), "grant_cap", 0) })
	testing.SetRealm(testing.NewUserRealm(opAddr))
	uassert.AbortsContains(t, cur, "owner only", func() { Unpause(cross(cur)) })

	ownBefore := bal(own)
	testing.SetRealm(testing.NewUserRealm(own))
	Withdraw(cross(cur), 1_000_000)
	if bal(own)-ownBefore != 1_000_000 {
		t.Fatal("withdraw did not reach the owner")
	}

	// --- pause by operator, unpause by owner
	testing.SetRealm(testing.NewUserRealm(opAddr))
	Pause(cross(cur))
	testing.SkipHeights(20)
	if r := grant(cur, newbie); r != "refused paused" {
		t.Fatalf("paused grant: %s", r)
	}
	testing.SetRealm(testing.NewUserRealm(own))
	Unpause(cross(cur))

	// --- two-step ownership
	testing.SetRealm(testing.NewUserRealm(own))
	TransferOwnership(cross(cur), newbie)
	testing.SetRealm(testing.NewUserRealm(thief))
	uassert.AbortsContains(t, cur, "not the pending owner", func() { AcceptOwnership(cross(cur)) })
	testing.SetRealm(testing.NewUserRealm(newbie))
	AcceptOwnership(cross(cur))
	if Owner() != newbie {
		t.Fatal("ownership not moved")
	}
	testing.SetRealm(testing.NewUserRealm(newbie))
	TransferOwnership(cross(cur), own)
	testing.SetRealm(testing.NewUserRealm(own))
	AcceptOwnership(cross(cur))

	// --- render shows the essentials
	out := Render("")
	for _, want := range []string{"# The tab", "Budget left", "Calls covered | 3", "grant_already_open", "call_not_allowed", "Worst case", tavernBookPath + ".Sign"} {
		if !strings.Contains(out, want) {
			t.Errorf("render missing %q", want)
		}
	}
}

func TestLoosenDelay(cur realm, t *testing.T) {
	if owner == "" {
		owner = testutils.TestAddress("owner")
	}
	own := owner
	testing.SetRealm(testing.NewUserRealm(own))
	base := Config().GrantCap

	// tightening is in force at once
	if r := SetLimit(cross(cur), "grant_cap", base-1); r != "in force" {
		t.Fatalf("tighten: %s", r)
	}
	if Config().GrantCap != base-1 {
		t.Fatal("tightening not applied")
	}
	// loosening waits
	testing.SetRealm(testing.NewUserRealm(own))
	if r := SetLimit(cross(cur), "grant_cap", 999_999_999); !strings.HasPrefix(r, "pending") {
		t.Fatalf("loosen: %s", r)
	}
	if Config().GrantCap != base-1 {
		t.Fatal("loosening applied at once")
	}
	// a tightening made meanwhile must not pull the pending loosening forward
	testing.SetRealm(testing.NewUserRealm(own))
	SetLimit(cross(cur), "max_strikes", 1)
	if Config().GrantCap != base-1 || Config().MaxStrikes != 1 {
		t.Fatalf("tightening pulled loosening forward: cap %d strikes %d", Config().GrantCap, Config().MaxStrikes)
	}
	// after the delay it applies, with the tightening kept
	testing.SkipHeights(int64(loosenDelay.Seconds()/5) + 1)
	ApplyPending(cross(cur))
	if Config().GrantCap != 999_999_999 || Config().MaxStrikes != 1 {
		t.Fatalf("after delay: cap %d strikes %d", Config().GrantCap, Config().MaxStrikes)
	}
	// widening the allowed calls waits too
	testing.SetRealm(testing.NewUserRealm(own))
	if r := AllowCall(cross(cur), "gno.land/r/x/y", "Z", 0, 0, 0); !strings.HasPrefix(r, "pending") {
		t.Fatalf("allow call: %s", r)
	}
	testing.SetRealm(testing.NewUserRealm(own))
	if r := DisallowCall(cross(cur), "gno.land/r/x/y", "Z"); r != "in force" {
		t.Fatalf("disallow: %s", r)
	}
	// shortening the delay is refused
	testing.SetRealm(testing.NewUserRealm(own))
	uassert.AbortsContains(t, cur, "shortening the delay", func() { SetLoosenDelay(cross(cur), 1) })
	// reset to defaults for other tests
	testing.SetRealm(testing.NewUserRealm(own))
	CancelPending(cross(cur))
	cfg = DefaultConfig()
}

func TestStatsIsJSONShaped(t *testing.T) {
	s := Stats()
	if !strings.HasPrefix(s, `{"realm":`) || !strings.HasSuffix(s, "]}") {
		t.Fatalf("stats: %s", s)
	}
	for _, k := range []string{`"covered":`, `"rules":{"allowed":[{"pkgPath":`, `"cooldown":30`, `"recent":[`} {
		if !strings.Contains(s, k) {
			t.Fatalf("missing %s in %s", k, s)
		}
	}
}
