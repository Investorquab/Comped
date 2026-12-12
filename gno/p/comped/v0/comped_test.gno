package comped

import (
	"encoding/hex"
	"testing"
	"time"
)

const (
	book    = "gno.land/r/test/tavernbook"
	realm0  = "gno.land/r/test/sponsor"
	alice   = address("g1c0j899h88nwyvnzvh5jagpq6fkkyuj76nld6t0")
	bob     = address("g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5")
	pubHex  = "df4d12644c6bb0393425da0cb9cae97abda3cb90ad2dc527d02babe68d5e3132"
	sigHex  = "67a2c8275fdd5ad467b73fa47601f46e674a0e69f0f33a4f691fa030efa94cbf3f9172847adae25a5bc5ef615782fb1c8753be0748b69446be947f0cae403104"
	gas     = int64(3_100_000)
	deposit = int64(79_300)
)

var t0 = time.Date(2026, 12, 13, 9, 0, 0, 0, time.UTC)

func baseConfig() Config {
	return Config{
		Allowed:      []AllowedCall{{PkgPath: book, Func: "Sign", Limit: FuncLimit{MaxGas: 5_000_000, MaxDeposit: 120_000, MaxArgsBytes: 280}}},
		NoCoins:      true,
		PlainOnly:    true,
		MaxUserMsgs:  1,
		GasPriceNum:  1,
		GasPriceDen:  1000,
		FeeMarginPct: 120,
		GrantCap:     150_000,
		Window:       24 * time.Hour,
		GrantTTL:     time.Hour,
		OneOpenGrant: true,
		MaxStrikes:   2,
	}
}

func fee() int64 { return (gas / 1000) * 12 / 10 }

func req(mode Mode, user address) Request {
	return Request{
		Mode: mode, User: user,
		Call:   Call{PkgPath: book, Func: "Sign", GasWanted: gas, Deposit: deposit, ArgsBytes: 40, MsgCount: 1},
		Amount: fee() + deposit, Budget: 10_000_000, Now: t0, Height: 100,
	}
}

func eval(t *testing.T, p *Policy, cfg Config, l *Ledger, r Request) *Refusal {
	t.Helper()
	if ref := p.Identify(&r, cfg); ref != nil {
		return ref
	}
	return p.Evaluate(r, cfg, l)
}

func cover(t *testing.T, p *Policy, cfg Config, l *Ledger, r Request) {
	t.Helper()
	if ref := p.Identify(&r, cfg); ref != nil {
		t.Fatalf("identify: %v", ref)
	}
	l.Sweep(r.Identity, r.Now, r.Height)
	if ref := p.Evaluate(r, cfg, l); ref != nil {
		t.Fatalf("expected covered, got %v", ref)
	}
	l.RecordCovered(r, cfg, r.Amount-r.Call.Deposit, r.Call.Deposit)
}

func expect(t *testing.T, got *Refusal, want Code) {
	t.Helper()
	if want == "" {
		if got != nil {
			t.Fatalf("expected pass, got %v", got)
		}
		return
	}
	if got == nil {
		t.Fatalf("expected %s, got pass", want)
	}
	if got.Code != want {
		t.Fatalf("expected %s, got %s (%s)", want, got.Code, got.Detail)
	}
}

func TestHappyPath(t *testing.T) {
	cfg, l, p := baseConfig(), NewLedger(), NewPolicy(realm0, nil)
	expect(t, eval(t, p, cfg, l, req(ModeGrant, alice)), "")
	expect(t, eval(t, p, cfg, l, req(ModeCosign, alice)), "")
}

func TestWhatRules(t *testing.T) {
	cfg, l, p := baseConfig(), NewLedger(), NewPolicy(realm0, nil)
	cases := []struct {
		name string
		mut  func(r *Request)
		want Code
	}{
		{"other function", func(r *Request) { r.Call.Func = "Drain" }, CodeCallNotAllowed},
		{"other realm", func(r *Request) { r.Call.PkgPath = "gno.land/r/evil/x" }, CodeCallNotAllowed},
		{"coins attached", func(r *Request) { r.Call.Send = 1 }, CodeCoinsAttached},
		{"run", func(r *Request) { r.Call.IsRun = true }, CodeNotPlainCall},
		{"addpkg", func(r *Request) { r.Call.IsAddPkg = true }, CodeNotPlainCall},
		{"two user msgs", func(r *Request) { r.Mode = ModeCosign; r.Call.MsgCount = 2 }, CodeTooManyMsgs},
		{"gas over cap", func(r *Request) { r.Call.GasWanted = 6_000_000; r.Amount = 7_201 + deposit }, CodeGasCap},
		{"deposit over cap", func(r *Request) { r.Call.Deposit = 130_000; r.Amount = fee() + 130_000 }, CodeDepositCap},
		{"args too large", func(r *Request) { r.Call.ArgsBytes = 281 }, CodeArgsTooLarge},
		{"round sum", func(r *Request) { r.Amount = 100_000 }, CodeAmountNotExact},
		{"one ugnot over", func(r *Request) { r.Amount = fee() + deposit + 1 }, CodeAmountNotExact},
		{"amount below deposit", func(r *Request) { r.Amount = deposit - 1 }, CodeAmountNotExact},
		{"no gas", func(r *Request) { r.Call.GasWanted = 0 }, CodeAmountNotExact},
	}
	for _, c := range cases {
		r := req(ModeGrant, alice)
		c.mut(&r)
		got := eval(t, p, cfg, l, r)
		if got == nil || got.Code != c.want {
			t.Errorf("%s: want %s, got %v", c.name, c.want, got)
		}
	}
}

func TestGrantCap(t *testing.T) {
	cfg, l, p := baseConfig(), NewLedger(), NewPolicy(realm0, nil)
	cfg.GrantCap = 50_000
	expect(t, eval(t, p, cfg, l, req(ModeGrant, alice)), CodeGrantCap)
}

func TestOneOpenGrantAndStrikes(t *testing.T) {
	cfg, l, p := baseConfig(), NewLedger(), NewPolicy(realm0, nil)
	r := req(ModeGrant, alice)
	cover(t, p, cfg, l, r)
	// a second grant before the first is used or expired
	r.Now = t0.Add(time.Minute)
	expect(t, eval(t, p, cfg, l, r), CodeOpenGrant)
	// co-sign doesn't hand out money, so it isn't blocked by an open grant
	rc := r
	rc.Mode = ModeCosign
	expect(t, eval(t, p, cfg, l, rc), "")
	// grant expires unused: strike 1, a new grant is allowed
	r.Now = t0.Add(2 * time.Hour)
	cover(t, p, cfg, l, r)
	if got := l.Strikes("addr:"+alice.String(), r.Now); got != 1 {
		t.Fatalf("strikes = %d", got)
	}
	// second expires unused: strike 2 = MaxStrikes, struck out
	r.Now = t0.Add(4 * time.Hour)
	expect(t, eval(t, p, cfg, l, r), CodeStruckOut)
	// a confirmed grant is not a strike
	l2 := NewLedger()
	r2 := req(ModeGrant, bob)
	cover(t, p, cfg, l2, r2)
	if !l2.CloseGrant(bob, false, t0.Add(time.Minute), 101, "") {
		t.Fatal("close failed")
	}
	r2.Now = t0.Add(3 * time.Hour)
	cover(t, p, cfg, l2, r2)
	if l2.Strikes("addr:"+bob.String(), r2.Now) != 0 || l2.Confirmed != 1 {
		t.Fatal("confirmed grant counted as strike")
	}
}

func TestCooldownAndRate(t *testing.T) {
	cfg, l, p := baseConfig(), NewLedger(), NewPolicy(realm0, nil)
	cfg.Cooldown = 10 * time.Minute
	cfg.MaxCallsPerWindow = 2
	r := req(ModeCosign, alice)
	cover(t, p, cfg, l, r)
	r.Now = t0.Add(5 * time.Minute)
	expect(t, eval(t, p, cfg, l, r), CodeCooldown)
	r.Now = t0.Add(11 * time.Minute)
	cover(t, p, cfg, l, r)
	r.Now = t0.Add(30 * time.Minute)
	expect(t, eval(t, p, cfg, l, r), CodeRateLimit)
	r.Now = t0.Add(25 * time.Hour) // next window
	expect(t, eval(t, p, cfg, l, r), "")
}

func TestIdentityBudget(t *testing.T) {
	cfg, l, p := baseConfig(), NewLedger(), NewPolicy(realm0, nil)
	one := fee() + deposit
	cfg.IdentityWindowCap = 2 * one
	cfg.IdentityTotalCap = 3 * one
	r := req(ModeCosign, alice)
	cover(t, p, cfg, l, r)
	cover(t, p, cfg, l, r)
	expect(t, eval(t, p, cfg, l, r), CodeIdentityWindow)
	r.Now = t0.Add(25 * time.Hour)
	cover(t, p, cfg, l, r)
	expect(t, eval(t, p, cfg, l, r), CodeIdentityTotal)
}

func TestProjectBudgetAndReserve(t *testing.T) {
	cfg, l, p := baseConfig(), NewLedger(), NewPolicy(realm0, nil)
	one := fee() + deposit
	cfg.ProjectWindowCap = one
	cfg.ProjectTotalCap = 2 * one
	cover(t, p, cfg, l, req(ModeCosign, alice))
	expect(t, eval(t, p, cfg, l, req(ModeCosign, bob)), CodeProjectWindow)
	r := req(ModeCosign, bob)
	r.Now = t0.Add(25 * time.Hour)
	cover(t, p, cfg, l, r)
	r.Now = t0.Add(50 * time.Hour)
	expect(t, eval(t, p, cfg, l, r), CodeProjectTotal)

	cfg2, l2 := baseConfig(), NewLedger()
	cfg2.ReserveFloor = 9_950_000
	expect(t, eval(t, p, cfg2, l2, req(ModeCosign, alice)), CodeReserveFloor)
}

func TestWhoRules(t *testing.T) {
	cfg, l, p := baseConfig(), NewLedger(), NewPolicy(realm0, nil)
	cfg.NewUsersOnly = true
	cfg.NewUserMaxBalance = 1_000
	r := req(ModeGrant, alice)
	r.UserBalance = 5_000_000
	expect(t, eval(t, p, cfg, l, r), CodeNotNewUser)

	cfg = baseConfig()
	cfg.FirstTimeOnly = true
	cover(t, p, cfg, l, req(ModeCosign, alice))
	r = req(ModeCosign, alice)
	r.Now = t0.Add(48 * time.Hour)
	expect(t, eval(t, p, cfg, l, r), CodeNotFirstTime)

	cfg = baseConfig()
	l.Block(bob.String())
	expect(t, eval(t, p, cfg, l, req(ModeCosign, bob)), CodeBlocked)
	l.Unblock(bob.String())
	expect(t, eval(t, p, cfg, l, req(ModeCosign, bob)), "")
}

func voucherFor(user address, identity string, expires int64, sig string) *Voucher {
	v, err := ParseVoucher(identity, user, expires, sig)
	if err != nil {
		panic(err)
	}
	return v
}

func TestVouchers(t *testing.T) {
	pk, _ := hex.DecodeString(pubHex)
	cfg, l, p := baseConfig(), NewLedger(), NewPolicy(realm0, pk)
	cfg.RequireVoucher = true

	expect(t, eval(t, p, cfg, l, req(ModeGrant, alice)), CodeVoucherMissing)

	r := req(ModeGrant, alice)
	r.Voucher = voucherFor(alice, "github-4242", 2_000_000_000, sigHex)
	expect(t, eval(t, p, cfg, l, r), "")
	if ref := p.Identify(&r, cfg); ref != nil || r.Identity != "id:github-4242" {
		t.Fatalf("identity = %q (%v)", r.Identity, ref)
	}

	// voucher for alice used by bob
	r = req(ModeGrant, bob)
	r.Voucher = voucherFor(alice, "github-4242", 2_000_000_000, sigHex)
	expect(t, eval(t, p, cfg, l, r), CodeVoucherMismatch)

	// identity swapped: signature no longer matches
	r = req(ModeGrant, alice)
	r.Voucher = voucherFor(alice, "github-9999", 2_000_000_000, sigHex)
	expect(t, eval(t, p, cfg, l, r), CodeVoucherInvalid)

	// expired
	r = req(ModeGrant, alice)
	r.Voucher = voucherFor(alice, "github-4242", 2_000_000_000, sigHex)
	r.Now = time.Unix(2_000_000_001, 0)
	expect(t, eval(t, p, cfg, l, r), CodeVoucherExpired)

	// a voucher for another project's realm doesn't verify here
	p2 := NewPolicy("gno.land/r/other/sponsor", pk)
	r = req(ModeGrant, alice)
	r.Voucher = voucherFor(alice, "github-4242", 2_000_000_000, sigHex)
	if ref := p2.Identify(&r, cfg); ref == nil || ref.Code != CodeVoucherInvalid {
		t.Fatalf("cross-project voucher accepted: %v", ref)
	}

	// without a key, a given voucher is refused rather than trusted
	p3 := NewPolicy(realm0, nil)
	cfg.RequireVoucher = false
	r = req(ModeGrant, alice)
	r.Voucher = voucherFor(alice, "github-4242", 2_000_000_000, sigHex)
	expect(t, eval(t, p3, cfg, l, r), CodeVoucherInvalid)
}

func TestBreaker(t *testing.T) {
	cfg, l, p := baseConfig(), NewLedger(), NewPolicy(realm0, nil)
	one := fee() + deposit
	cfg.Breaker = Breaker{Period: time.Hour, MaxSpend: 2 * one, MaxRefusals: 3}
	cover(t, p, cfg, l, req(ModeCosign, alice))
	cover(t, p, cfg, l, req(ModeCosign, bob))
	// a third call would pass the hour's spend limit
	expect(t, eval(t, p, cfg, l, req(ModeCosign, alice)), CodeBreaker)
	// refusals trip it too
	l2 := NewLedger()
	bad := req(ModeCosign, alice)
	bad.Call.Func = "Drain"
	for i := 0; i < 4; i++ {
		if ref := eval(t, p, cfg, l2, bad); ref != nil {
			l2.RecordRefused(bad, cfg, ref)
		}
	}
	if !l2.Tripped {
		t.Fatal("breaker did not trip on refusals")
	}
	expect(t, eval(t, p, cfg, l2, req(ModeCosign, bob)), CodeBreaker)
	l2.ResetBreaker(t0, 200)
	expect(t, eval(t, p, cfg, l2, req(ModeCosign, bob)), "")
}

func TestCustomRule(t *testing.T) {
	cfg, l := baseConfig(), NewLedger()
	noBob := RuleFunc{RuleName: "no_bob", Fn: func(r Request, c Config, l *Ledger) *Refusal {
		if r.User == bob {
			return &Refusal{Code: "no_bob"}
		}
		return nil
	}}
	p := NewPolicy(realm0, nil, noBob)
	expect(t, eval(t, p, cfg, l, req(ModeCosign, alice)), "")
	got := eval(t, p, cfg, l, req(ModeCosign, bob))
	if got == nil || got.Code != "no_bob" || got.Rule != "no_bob" {
		t.Fatalf("custom rule: %v", got)
	}
}

func TestLoosens(t *testing.T) {
	old := baseConfig()
	tight := baseConfig()
	tight.GrantCap = 100_000
	tight.Cooldown = time.Hour
	if Loosens(old, tight) {
		t.Fatal("tightening reported as loosening")
	}
	cases := map[string]func(c *Config){
		"raise grant cap":    func(c *Config) { c.GrantCap = 200_000 },
		"remove grant cap":   func(c *Config) { c.GrantCap = 0 },
		"new allowed call":   func(c *Config) { c.Allowed = append(c.Allowed, AllowedCall{PkgPath: book, Func: "Burn"}) },
		"raise deposit cap":  func(c *Config) { c.Allowed[0].Limit.MaxDeposit = 999_999 },
		"allow coins":        func(c *Config) { c.NoCoins = false },
		"shorter window":     func(c *Config) { c.Window = time.Hour },
		"more strikes":       func(c *Config) { c.MaxStrikes = 5 },
		"lower reserve":      func(c *Config) { c.ReserveFloor = -1 },
		"bigger fee margin":  func(c *Config) { c.FeeMarginPct = 200 },
		"longer grant ttl":   func(c *Config) { c.GrantTTL = 48 * time.Hour },
		"drop voucher":       func(c *Config) { c.RequireVoucher = false },
		"higher gas price":   func(c *Config) { c.GasPriceNum = 2 },
		"breaker spend up":   func(c *Config) { c.Breaker.MaxSpend = 1 },
	}
	for name, mut := range cases {
		o := baseConfig()
		o.RequireVoucher = true
		o.Breaker.MaxSpend = 0
		if name == "breaker spend up" {
			o.Breaker.MaxSpend = 1
			n := o
			n.Breaker.MaxSpend = 2
			if !Loosens(o, n) {
				t.Errorf("%s: not detected", name)
			}
			continue
		}
		n := baseConfig()
		n.RequireVoucher = true
		n.Allowed = []AllowedCall{o.Allowed[0]}
		mut(&n)
		if !Loosens(o, n) {
			t.Errorf("%s: not detected", name)
		}
	}
}

func TestDryRunChangesNothing(t *testing.T) {
	cfg, l, p := baseConfig(), NewLedger(), NewPolicy(realm0, nil)
	for i := 0; i < 5; i++ {
		eval(t, p, cfg, l, req(ModeGrant, alice))
	}
	if l.Covered != 0 || l.Refused != 0 || l.UniqueIdentities() != 0 || len(l.History(10)) != 0 {
		t.Fatal("evaluate changed the ledger")
	}
}

func TestHistoryRing(t *testing.T) {
	l := NewLedger()
	for i := 0; i < historySize+10; i++ {
		l.Note(t0, int64(i), "n", itoa(int64(i)))
	}
	h := l.History(3)
	if len(h) != 3 || h[0].Height != int64(historySize+9) || h[2].Height != int64(historySize+7) {
		t.Fatalf("history order wrong: %v %v %v", h[0].Height, h[1].Height, h[2].Height)
	}
}
