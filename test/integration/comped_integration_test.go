// Integration test for Comped on an in-memory gno.land node (gno v1.8.1).
// Run with scripts/integration.sh, which copies this file into a gno
// checkout's gno.land/pkg/gnoclient package.
package gnoclient

import (
	"context"
	"encoding/json"
	"os/exec"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/gnolang/gno/gno.land/pkg/gnoland"
	"github.com/gnolang/gno/gno.land/pkg/gnoland/ugnot"
	"github.com/gnolang/gno/gno.land/pkg/integration"
	"github.com/gnolang/gno/gno.land/pkg/sdk/vm"
	"github.com/gnolang/gno/gnovm/pkg/gnoenv"
	"github.com/gnolang/gno/gnovm/pkg/gnolang"
	"github.com/gnolang/gno/tm2/pkg/amino"
	rpcclient "github.com/gnolang/gno/tm2/pkg/bft/rpc/client"
	"github.com/gnolang/gno/tm2/pkg/crypto"
	"github.com/gnolang/gno/tm2/pkg/crypto/secp256k1"
	"github.com/gnolang/gno/tm2/pkg/log"
	"github.com/gnolang/gno/tm2/pkg/sdk/bank"
	"github.com/gnolang/gno/tm2/pkg/std"
)

const (
	ns          = "g1lgewvk845mr04qdegs72k28qksfwhefka4k26c"
	sponsorPath = "gno.land/r/" + ns + "/comped/sponsor"
	bookPath    = "gno.land/r/" + ns + "/comped/tavernbook"
	chainID     = "tendermint_test"
)

type node struct {
	t   *testing.T
	c   Client
	log *strings.Builder
}

func (n *node) acct(a crypto.Address) (uint64, uint64, int64) {
	acc, _, err := n.c.QueryAccount(a)
	if err != nil {
		return 0, 0, -1
	}
	return acc.AccountNumber, acc.Sequence, acc.Coins.AmountOf(ugnot.Denom)
}

func (n *node) bal(a crypto.Address) int64 { _, _, b := n.acct(a); return b }

func sign(t *testing.T, tx *std.Tx, pk crypto.PrivKey, num, seq uint64) std.Signature {
	bz, err := tx.GetSignBytes(chainID, num, seq)
	require.NoError(t, err)
	sig, err := pk.Sign(bz)
	require.NoError(t, err)
	return std.Signature{PubKey: pk.PubKey(), Signature: sig}
}

// send signs msgs with each key in order (first pays) and broadcasts.
func (n *node) send(fee std.Fee, msgs []std.Msg, keys ...crypto.PrivKey) (gasUsed int64, events string, err string) {
	tx := &std.Tx{Msgs: msgs, Fee: fee}
	for _, k := range keys {
		num, seq, _ := n.acct(k.PubKey().Address())
		tx.Signatures = append(tx.Signatures, sign(n.t, tx, k, num, seq))
	}
	res, e := n.c.BroadcastTxCommit(tx)
	if e != nil {
		return 0, "", e.Error()
	}
	if res.CheckTx.IsErr() {
		return 0, "", firstLine(res.CheckTx.Log)
	}
	ev, _ := amino.MarshalJSON(res.DeliverTx.Events)
	if res.DeliverTx.IsErr() {
		return res.DeliverTx.GasUsed, string(ev), firstLine(res.DeliverTx.Log) + " " + firstLine(res.DeliverTx.Error.Error())
	}
	return res.DeliverTx.GasUsed, string(ev), ""
}

func (n *node) simulate(fee std.Fee, msgs []std.Msg, keys ...crypto.PrivKey) (int64, string) {
	tx := &std.Tx{Msgs: msgs, Fee: fee}
	for _, k := range keys {
		num, seq, _ := n.acct(k.PubKey().Address())
		tx.Signatures = append(tx.Signatures, sign(n.t, tx, k, num, seq))
	}
	res, err := n.c.Simulate(tx)
	if err != nil {
		return 0, "ERR " + err.Error()
	}
	ev, _ := amino.MarshalJSON(res.Events)
	if res.IsErr() {
		return res.GasUsed, "ERR " + res.Log
	}
	return res.GasUsed, string(ev)
}

func (n *node) qeval(path, expr string) string {
	out, _, err := n.c.QEval(path, expr)
	if err != nil {
		return "ERR " + err.Error()
	}
	return strings.TrimSpace(out)
}

func (n *node) note(s string) {
	n.log.WriteString(s + "\n")
	n.t.Log(s)
}

// depositOf sums the StorageDepositEvent fee deltas in an events JSON.
func depositOf(events string) int64 {
	var total int64
	for _, part := range strings.Split(events, `"fee_delta":"`)[1:] {
		end := strings.Index(part, "ugnot")
		v, _ := strconv.ParseInt(part[:end], 10, 64)
		total += v
	}
	return total
}

func maxFee(gas int64) int64 { return ((gas+999)/1000*120 + 99) / 100 }

// boot starts an in-memory node with the three packages deployed by test1.
func boot(t *testing.T) (*node, crypto.PrivKey, string, func()) {
	config := integration.TestingMinimalNodeConfig(gnoenv.RootDir())
	loader := integration.NewPkgsLoader()
	examples := filepath.Join(gnoenv.RootDir(), "examples")
	// scripts/integration.sh links the repo's packages into examples/
	for _, p := range []string{"gno.land/p/" + ns + "/comped/v0", sponsorPath, bookPath} {
		require.NoError(t, loader.LoadPackage(examples, filepath.Join(examples, p), ""))
	}
	opPK, err := integration.GeneratePrivKeyFromMnemonic(integration.DefaultAccount_Seed, "", 0, 0)
	require.NoError(t, err)
	meta, err := loader.GenerateTxs(opPK, std.NewFee(50000, std.MustParseCoin(ugnot.ValueString(1000000))), nil)
	require.NoError(t, err)
	state := config.Genesis.AppState.(gnoland.GnoGenesisState)
	state.Txs = append(state.Txs, meta...)
	config.Genesis.AppState = state

	nd, remote := integration.TestingInMemoryNode(t, log.NewNoopLogger(), config)
	rpc, err := rpcclient.NewHTTPClient(remote)
	require.NoError(t, err)
	n := &node{t: t, c: Client{RPCClient: rpc}, log: &strings.Builder{}}
	return n, opPK, remote, func() { nd.Stop() }
}

func TestCompedIntegration(t *testing.T) {
	n, opPK, _, stop := boot(t)
	defer stop()
	op := opPK.PubKey().Address()
	sponsorAddr := gnolang.DerivePkgCryptoAddr(sponsorPath)
	bigFee := std.NewFee(30_000_000, std.MustParseCoin("3000000ugnot"))

	// storage held by each package after deploy (for the mainnet GNOT estimate)
	for _, p := range []string{"gno.land/p/" + ns + "/comped/v0", sponsorPath, bookPath} {
		res, err := n.c.RPCClient.ABCIQuery(context.Background(), "vm/qstorage", []byte(p))
		if err == nil && res.Response.Error == nil {
			n.note("storage " + p + ": " + strings.TrimSpace(string(res.Response.Data)))
		}
	}
	n.note("owner: " + n.qeval(sponsorPath, "Owner()") + " operator(test1): " + op.String())

	// fund the sponsor realm with 50 GNOT
	_, _, e := n.send(bigFee, []std.Msg{bank.MsgSend{FromAddress: op, ToAddress: sponsorAddr, Amount: std.MustParseCoins("50000000ugnot")}}, opPK)
	require.Empty(t, e)

	// --- measure the covered call (as a probe, by the operator)
	line := "Two pints and a song for the house"
	probe := vm.MsgCall{Caller: op, PkgPath: bookPath, Func: "Sign", Args: []string{line}, MaxDeposit: std.MustParseCoins("1000000ugnot")}
	gas, ev := n.simulate(bigFee, []std.Msg{probe}, opPK)
	if strings.HasPrefix(ev, "ERR") { t.Fatalf("probe simulate: %.600s", ev) }
	dep := depositOf(ev)
	n.note("probe Sign on an empty book: gas " + itoa(gas) + ", deposit " + itoa(dep))
	_, _, e = n.send(bigFee, []std.Msg{probe}, opPK)
	require.Empty(t, e)
	gas, ev = n.simulate(bigFee, []std.Msg{probe}, opPK)
	dep = depositOf(ev)
	n.note("probe Sign on a book with one line: gas " + itoa(gas) + ", deposit " + itoa(dep))

	// ================= grant flow =================
	userPK := secp256k1.GenPrivKey()
	user := userPK.PubKey().Address()
	require.Equal(t, int64(-1), n.bal(user), "user starts with no account")
	gasW := gas * 3 / 2         // headroom: the user's call also confirms the grant
	depW := dep + 30_000        // headroom for the confirm's ledger writes
	amount := maxFee(gasW) + depW
	grantMsg := vm.MsgCall{Caller: op, PkgPath: sponsorPath, Func: "Grant", Args: []string{
		user.String(), bookPath, "Sign", itoa(gasW), itoa(depW), itoa(int64(len(line))), itoa(amount), "", "0", ""}}
	dry := n.qeval(sponsorPath, "DryRun(\"grant\", \""+user.String()+"\", \""+bookPath+"\", \"Sign\", "+itoa(gasW)+", "+itoa(depW)+", "+itoa(int64(len(line)))+", 1, "+itoa(amount)+")")
	require.Contains(t, dry, "covered", "dry run of the grant: "+dry)
	ggas, gev, e := n.send(bigFee, []std.Msg{grantMsg}, opPK)
	require.Empty(t, e)
	n.note("Grant (first ever): gas " + itoa(ggas) + ", sponsor ledger deposit " + itoa(depositOf(gev)) + ", sent " + itoa(amount) + ", user balance " + itoa(n.bal(user)))
	require.Equal(t, amount, n.bal(user), "user holds exactly the grant")
	require.Equal(t, "(true bool)", n.qeval(sponsorPath, "HasOpenGrant(\""+user.String()+"\")"))

	// the user signs their own call, paying from the grant
	userFee := std.NewFee(gasW, std.NewCoin("ugnot", maxFee(gasW)))
	call := vm.MsgCall{Caller: user, PkgPath: bookPath, Func: "Sign", Args: []string{line}, MaxDeposit: std.NewCoins(std.NewCoin("ugnot", depW))}
	ugas, uev, e := n.send(userFee, []std.Msg{call}, userPK)
	require.Empty(t, e, "user's call with grant money")
	// closing the grant must not free sponsor storage: Gno would refund it
	// to the user, who signs this transaction
	require.NotContains(t, uev, "StorageUnlockEvent", "user's call frees no storage: "+uev)
	require.Equal(t, amount-maxFee(gasW)-depositOf(uev), n.bal(user), "user keeps only the unused deposit headroom")
	n.note("user Sign (grant): gas " + itoa(ugas) + ", deposit " + itoa(depositOf(uev)) + ", left with " + itoa(n.bal(user)))
	require.Equal(t, "(false bool)", n.qeval(sponsorPath, "HasOpenGrant(\""+user.String()+"\")"), "confirm closed the grant")

	// a second grant right away is refused (cooldown) and nothing is sent
	before := n.bal(user)
	_, gev2, e := n.send(bigFee, []std.Msg{grantMsg}, opPK)
	require.Empty(t, e)
	require.Equal(t, before, n.bal(user))
	n.note("second grant: refused, user balance unchanged; events " + itoa(int64(len(gev2))) + " bytes")

	// ================= co-sign flow =================
	guestPK := secp256k1.GenPrivKey()
	guest := guestPK.PubKey().Address()
	// a brand-new address can't sign: one tiny transfer creates it
	_, _, e = n.send(bigFee, []std.Msg{bank.MsgSend{FromAddress: op, ToAddress: guest, Amount: std.MustParseCoins("1ugnot")}}, opPK)
	require.Empty(t, e)

	gcall := vm.MsgCall{Caller: guest, PkgPath: bookPath, Func: "Sign", Args: []string{"A guest with no wallet signs in"}, MaxDeposit: std.NewCoins(std.NewCoin("ugnot", dep+5_000))}
	admitArgs := func(fn string, amt, deposit, g int64) []string {
		return []string{guest.String(), bookPath, fn, itoa(g), itoa(deposit), "30", "1", itoa(amt), "", "0", ""}
	}
	// simulate first with generous numbers, then use the measured ones
	cdep := dep + 5_000
	build := func(g int64) []std.Msg {
		return []std.Msg{
			vm.MsgCall{Caller: op, PkgPath: sponsorPath, Func: "Admit", Args: admitArgs("Sign", maxFee(g)+cdep, cdep, g)},
			bank.MsgSend{FromAddress: op, ToAddress: guest, Amount: std.NewCoins(std.NewCoin("ugnot", cdep))},
			gcall,
		}
	}
	sgas, sev := n.simulate(std.NewFee(34_000_000, std.NewCoin("ugnot", maxFee(34_000_000))), build(34_000_000), opPK, guestPK)
	n.note("co-sign simulate: gas " + itoa(sgas) + ", deposits " + itoa(depositOf(sev)))
	if sgas == 0 {
		t.Fatalf("co-sign simulate: %.800s", sev)
	}
	cgas := sgas * 115 / 100
	msgs := build(cgas)
	opBefore, guestBefore, sponsorBefore := n.bal(op), n.bal(guest), n.bal(sponsorAddr)
	cg, cev, e := n.send(std.NewFee(cgas, std.NewCoin("ugnot", maxFee(cgas))), msgs, opPK, guestPK)
	require.Empty(t, e, "co-signed tx")
	n.note("co-sign: gas " + itoa(cg) + ", deposits " + itoa(depositOf(cev)) +
		"; operator " + itoa(n.bal(op)-opBefore) + ", guest " + itoa(n.bal(guest)-guestBefore) + ", sponsor budget " + itoa(n.bal(sponsorAddr)-sponsorBefore))
	require.GreaterOrEqual(t, n.bal(guest), guestBefore, "guest paid nothing")
	require.Equal(t, "(3 int)", n.qeval(bookPath, "Count()"))

	// co-sign refusal: a disallowed function, the user's call never runs
	bad := []std.Msg{
		vm.MsgCall{Caller: op, PkgPath: sponsorPath, Func: "Admit", Args: admitArgs("Drain", maxFee(cgas)+cdep, cdep, cgas)},
		gcall,
	}
	_, simBad := n.simulate(std.NewFee(cgas, std.NewCoin("ugnot", maxFee(cgas))), bad, opPK, guestPK)
	require.Contains(t, simBad, "call_not_allowed")
	n.note("co-sign refusal caught in simulation: call_not_allowed (not broadcast)")
	require.Equal(t, "(3 int)", n.qeval(bookPath, "Count()"))

	// cost of later grants to new users (ledger writes paid by the operator)
	for i := 0; i < 3; i++ {
		k := secp256k1.GenPrivKey().PubKey().Address()
		m := vm.MsgCall{Caller: op, PkgPath: sponsorPath, Func: "Grant", Args: []string{
			k.String(), bookPath, "Sign", itoa(gasW), itoa(depW), "30", itoa(amount), "", "0", ""}}
		g2, ev2, e := n.send(bigFee, []std.Msg{m}, opPK)
		require.Empty(t, e)
		n.note("Grant to a new user #" + itoa(int64(i+2)) + ": gas " + itoa(g2) + ", ledger deposit " + itoa(depositOf(ev2)))
	}

	// ledger page renders
	page, _, err := n.c.QEval(sponsorPath, `Render("")`)
	require.NoError(t, err)
	require.Contains(t, page, "Calls covered | 5")
	raw, _, err := n.c.QEval(sponsorPath, "Stats()")
	require.NoError(t, err)
	q := strings.TrimSuffix(strings.TrimPrefix(raw, "("), " string)")
	js, err := strconv.Unquote(q)
	require.NoError(t, err)
	var st map[string]any
	require.NoError(t, json.Unmarshal([]byte(js), &st), js)
	require.EqualValues(t, 5, st["covered"])
	n.note("Stats() is valid JSON: " + itoa(int64(len(js))) + " bytes")
	n.note("ledger page OK")

	if out := os.Getenv("COMPED_EVIDENCE"); out != "" {
		_ = os.WriteFile(out, []byte(n.log.String()), 0o644)
	}
}

func itoa(v int64) string { return strconv.FormatInt(v, 10) }

func firstLine(s string) string {
	if i := strings.Index(s, "\n"); i > 0 {
		return s[:i]
	}
	return s
}

// TestCompedRelayerE2E runs the real relayer and SDK (Node.js) against the
// in-memory node: a guest key with no account signs the Tavern Book through
// co-signing, and a second fresh address gets a grant. See
// relayer/test/e2e.ts.
func TestCompedRelayerE2E(t *testing.T) {
	repo := os.Getenv("COMPED_REPO")
	if repo == "" {
		t.Skip("COMPED_REPO not set")
	}
	n, opPK, remote, stop := boot(t)
	defer stop()
	op := opPK.PubKey().Address()
	sponsorAddr := gnolang.DerivePkgCryptoAddr(sponsorPath)
	_, _, e := n.send(std.NewFee(30_000_000, std.MustParseCoin("3000000ugnot")),
		[]std.Msg{bank.MsgSend{FromAddress: op, ToAddress: sponsorAddr, Amount: std.MustParseCoins("50000000ugnot")}}, opPK)
	require.Empty(t, e)

	url := strings.Replace(remote, "tcp://", "http://", 1)
	cmd := exec.Command("node", filepath.Join(repo, "relayer/dist/test/e2e.js"))
	cmd.Env = append(os.Environ(),
		"COMPED_RPC_URL="+url,
		"COMPED_SPONSOR_PATH="+sponsorPath,
		"COMPED_BOOK_PATH="+bookPath,
		"COMPED_OPERATOR_MNEMONIC="+integration.DefaultAccount_Seed,
	)
	out, err := cmd.CombinedOutput()
	for _, l := range strings.Split(strings.TrimSpace(string(out)), "\n") {
		t.Log(l)
	}
	require.NoError(t, err, "e2e script failed")
	if p := os.Getenv("COMPED_EVIDENCE_E2E"); p != "" {
		_ = os.WriteFile(p, out, 0o644)
	}
}
