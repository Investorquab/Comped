// Package tavernbook is the demo project for Comped: a guest book anyone can
// sign with one short line. Newcomers sign it with no GNOT; the project's
// sponsor realm pays the fee and the storage.
package tavernbook

import (
	"strings"
	"time"

	"gno.land/r/g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5/comped/sponsor"
)

const maxLine = 140

type entry struct {
	Author address
	Line   string
	At     time.Time
}

var entries []entry

// Sign adds one line to the book. When the signer's call was paid by a
// Comped grant, it tells the sponsor realm the call ran.
func Sign(cur realm, line string) {
	line = strings.TrimSpace(line)
	if line == "" {
		panic("tavernbook: write something")
	}
	if len(line) > maxLine {
		panic("tavernbook: keep it under 140 bytes")
	}
	if strings.ContainsAny(line, "\n\r|<>[]`*_#!\\") {
		panic("tavernbook: plain text on one line, please")
	}
	author := cur.Previous().Address()
	entries = append(entries, entry{Author: author, Line: line, At: time.Now()})
	if sponsor.HasOpenGrant(author) && sponsor.CanConfirm(cur.PkgPath()) {
		sponsor.Confirm(cross(cur), author)
	}
}

// Count is the number of lines signed.
func Count() int { return len(entries) }

// Render shows the latest lines, newest first.
func Render(path string) string {
	var b strings.Builder
	b.WriteString("# Tavern Book\n\n")
	b.WriteString("Sign with one line. First-timers with an empty wallet: the house covers it. See the tab at [sponsor](/r/g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5/comped/sponsor).\n\n")
	if len(entries) == 0 {
		b.WriteString("Nobody has signed yet.\n")
		return b.String()
	}
	n := 0
	for i := len(entries) - 1; i >= 0 && n < 50; i-- {
		e := entries[i]
		a := e.Author.String()
		b.WriteString("- **" + a[:8] + "..." + a[len(a)-4:] + "**, " + e.At.UTC().Format("Jan 2 15:04") + ": " + e.Line + "\n")
		n++
	}
	return b.String()
}
