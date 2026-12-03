#!/usr/bin/env python3
"""Normalize a raw ESPN fantasy football season into data/espn-<year>.json.

Usage:
  python3 scripts/import_espn.py fetch <leagueId> <year> <rawDir> [--s2 ESPN_S2 --swid SWID]
  python3 scripts/import_espn.py build <rawDir> <outFile>

`fetch` downloads every view we need (public leagues need no cookies; private
leagues need the espn_s2 and SWID cookies of a league member). `build` turns the
raw files into the same season shape the site builds from Sleeper.
"""
import hashlib
import json
import os
import sys
import urllib.request

BASE = "https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/{year}/segments/0/leagues/{lid}"

POS = {1: "QB", 2: "RB", 3: "WR", 4: "TE", 5: "K", 16: "DEF"}
BENCH_SLOTS = {20, 21}  # bench, IR
PRO = {
    0: "FA", 1: "ATL", 2: "BUF", 3: "CHI", 4: "CIN", 5: "CLE", 6: "DAL", 7: "DEN", 8: "DET",
    9: "GB", 10: "TEN", 11: "IND", 12: "KC", 13: "LV", 14: "LAR", 15: "MIA", 16: "MIN",
    17: "NE", 18: "NO", 19: "NYG", 20: "NYJ", 21: "PHI", 22: "ARI", 23: "PIT", 24: "LAC",
    25: "SF", 26: "SEA", 27: "TB", 28: "WAS", 29: "CAR", 30: "JAX", 33: "BAL", 34: "HOU",
}


def get(url, cookies):
    req = urllib.request.Request(url, headers={"User-Agent": "league-history-importer"})
    if cookies:
        req.add_header("Cookie", cookies)
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read()


def fetch(lid, year, raw, s2=None, swid=None):
    os.makedirs(raw, exist_ok=True)
    cookies = f"espn_s2={s2}; SWID={swid}" if s2 and swid else None
    b = BASE.format(year=year, lid=lid)
    jobs = {
        "league.json": "?view=mSettings&view=mTeam&view=mStandings&view=mStatus",
        "matchups.json": "?view=mMatchup&view=mMatchupScore",
        "draft.json": "?view=mDraftDetail",
    }
    for w in range(1, 19):
        jobs[f"boxscore_w{w}.json"] = f"?view=mRoster&view=mBoxscore&scoringPeriodId={w}"
        jobs[f"tx_w{w}.json"] = f"?view=mTransactions2&scoringPeriodId={w}"
    for name, q in jobs.items():
        with open(os.path.join(raw, name), "wb") as f:
            f.write(get(b + q, cookies))
        print("fetched", name)


def load(raw, name):
    p = os.path.join(raw, name)
    return json.load(open(p)) if os.path.exists(p) else None


def player_info(entry_player):
    return {
        "name": entry_player.get("fullName"),
        "pos": POS.get(entry_player.get("defaultPositionId"), "?"),
        "nfl": PRO.get(entry_player.get("proTeamId"), ""),
    }


def lookup_players(year, ids, raw):
    """Names for drafted players who never appeared on a weekly roster (cached in rawDir)."""
    cache = os.path.join(raw, "players_extra.json")
    found = load(raw, "players_extra.json") or []
    if not {p["id"] for p in found} >= set(ids):
        url = f"https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/{year}/players?view=players_wl"
        req = urllib.request.Request(url, headers={
            "User-Agent": "league-history-importer",
            "x-fantasy-filter": json.dumps({"filterIds": {"value": ids}}),
        })
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                found = json.load(r)
            with open(cache, "w") as f:
                json.dump(found, f)
        except OSError as e:
            print(f"warning: could not look up {len(ids)} drafted players: {e}", file=sys.stderr)
    return {p["id"]: player_info(p) for p in found}


def build(raw, out):
    league = load(raw, "league.json")
    sched = load(raw, "matchups.json")["schedule"]
    s = league["settings"]
    ss = s["scheduleSettings"]
    year = league["seasonId"]
    reg_weeks = ss["matchupPeriodCount"]

    members = {m["id"]: m for m in league.get("members", [])}

    def owner_label(t):
        m = members.get(t.get("primaryOwner"), {})
        first, last = m.get("firstName") or "", (m.get("lastName") or "")[:1]
        return f"{first} {last}.".strip() if first else m.get("displayName", "?")

    # ESPN account ids (the same value as the SWID login cookie) are never stored:
    # a one-way hash still matches managers.json across seasons.
    def owner_id(guid):
        return "espn-" + hashlib.sha256(guid.encode()).hexdigest()[:16] if guid else None

    teams = []
    for t in league["teams"]:
        r = t["record"]["overall"]
        teams.append({
            "teamKey": f"espn{year}-{t['id']}",
            "sourceOwnerId": owner_id(t.get("primaryOwner")),
            "ownerLabel": owner_label(t),
            "teamName": (t.get("name") or f"{t.get('location', '')} {t.get('nickname', '')}").strip(),
            "wins": r["wins"], "losses": r["losses"], "ties": r["ties"],
            "pf": round(r["pointsFor"], 2), "pa": round(r["pointsAgainst"], 2),
            "seed": t.get("playoffSeed"),
            "finalRank": t.get("rankCalculatedFinal") or t.get("rankFinal") or None,
            "division": next((d["name"] for d in ss.get("divisions", []) if d["id"] == t.get("divisionId")), None),
        })
    key = {int(t["teamKey"].split("-")[1]): t["teamKey"] for t in teams}

    # Player directory + per-week lineups from the box scores.
    players = {}
    lineups = {}  # (week, espnTeamId) -> [ {player,pos,nfl,pts,slot,starter} ]
    owner_by_week = {}  # week -> {playerId: espnTeamId}
    for w in range(1, 19):
        box = load(raw, f"boxscore_w{w}.json")
        if not box:
            continue
        for g in box.get("schedule", []):
            if g.get("matchupPeriodId") != w:
                continue
            for side in ("home", "away"):
                team = g.get(side)
                if not team:
                    continue
                entries = (team.get("rosterForCurrentScoringPeriod") or {}).get("entries", [])
                rows = []
                for e in entries:
                    pe = e.get("playerPoolEntry") or {}
                    pl = pe.get("player") or {}
                    info = player_info(pl)
                    players[e["playerId"]] = info
                    owner_by_week.setdefault(w, {})[e["playerId"]] = team["teamId"]
                    rows.append({
                        **info,
                        "pts": round(pe.get("appliedStatTotal") or 0, 2),
                        "starter": e.get("lineupSlotId") not in BENCH_SLOTS,
                    })
                rows.sort(key=lambda x: (not x["starter"], -x["pts"]))
                lineups[(w, team["teamId"])] = rows

    games = []
    for g in sched:
        w = g["matchupPeriodId"]
        tier = g.get("playoffTierType", "NONE")
        kind = "regular" if tier == "NONE" else ("playoff" if tier == "WINNERS_BRACKET" else "consolation")
        h, a = g.get("home"), g.get("away")
        if not h or not a:  # playoff bye
            continue
        games.append({
            "week": w,
            "type": kind,
            "a": {"teamKey": key[h["teamId"]], "score": round(h["totalPoints"], 2),
                  "lineup": lineups.get((w, h["teamId"]), [])},
            "b": {"teamKey": key[a["teamId"]], "score": round(a["totalPoints"], 2),
                  "lineup": lineups.get((w, a["teamId"]), [])},
        })

    # Draft
    draft = []
    dd = load(raw, "draft.json")["draftDetail"]
    missing = [p["playerId"] for p in dd.get("picks", []) if p["playerId"] not in players]
    if missing:
        players.update(lookup_players(year, missing, raw))
    for p in dd.get("picks", []):
        info = players.get(p["playerId"], {"name": f"Player {p['playerId']}", "pos": "?", "nfl": ""})
        draft.append({
            "round": p["roundId"], "pick": p["roundPickNumber"], "overall": p["overallPickNumber"],
            "teamKey": key[p["teamId"]], "keeper": p.get("keeper", False), **info,
        })

    # Adds / drops
    moves = {t["teamKey"]: {"adds": 0, "drops": 0, "trades": 0} for t in teams}
    adds_by_week = {}  # week -> {(playerId, espnTeamId)}
    seen = set()
    for w in range(1, 19):
        tx = load(raw, f"tx_w{w}.json")
        if not tx:
            continue
        for t in tx.get("transactions", []):
            if t["id"] in seen or t.get("status") != "EXECUTED" or t.get("type") not in ("FREEAGENT", "WAIVER"):
                continue
            seen.add(t["id"])
            for it in t.get("items", []):
                if it.get("type") == "ADD":
                    moves[key[it["toTeamId"]]]["adds"] += 1
                    adds_by_week.setdefault(w, set()).add((it["playerId"], it["toTeamId"]))
                elif it.get("type") == "DROP":
                    moves[key[it["fromTeamId"]]]["drops"] += 1

    # Trades. ESPN's public API only shows trade votes, not the players moved, so
    # detect them from weekly rosters: a player who changes teams between two
    # weeks without a waiver/free-agent add to the new team was traded.
    trades = {}
    for w in range(1, 18):
        a, b = owner_by_week.get(w, {}), owner_by_week.get(w + 1, {})
        recent_adds = adds_by_week.get(w, set()) | adds_by_week.get(w + 1, set())
        for pid, frm in a.items():
            to = b.get(pid)
            if to is None or to == frm or (pid, to) in recent_adds:
                continue
            pair = tuple(sorted((frm, to)))
            tr = trades.setdefault((w + 1, pair), {"week": w + 1, "received": {}})
            tr["received"].setdefault(key[to], []).append(players.get(pid, {}).get("name", "?"))
    trades = sorted(trades.values(), key=lambda t: t["week"])
    for tr in trades:
        for k in tr["received"]:
            moves[k]["trades"] += 1

    champ = next((t["teamKey"] for t in teams if t["finalRank"] == 1), None)
    runner = next((t["teamKey"] for t in teams if t["finalRank"] == 2), None)

    season = {
        "year": year,
        "platform": "espn",
        "leagueName": s["name"],
        "status": "complete",
        "regularSeasonWeeks": reg_weeks,
        "playoffTeams": ss["playoffTeamCount"],
        "teams": teams,
        "games": games,
        "champion": champ,
        "runnerUp": runner,
        "draft": draft,
        "moves": moves,
        "trades": trades,
    }
    os.makedirs(os.path.dirname(out) or ".", exist_ok=True)
    with open(out, "w") as f:
        json.dump(season, f, separators=(",", ":"))
    print(f"wrote {out}: {len(teams)} teams, {len(games)} games, {len(draft)} picks, {len(trades)} trades")


if __name__ == "__main__":
    a = sys.argv[1:]
    if not a or a[0] not in ("fetch", "build"):
        print(__doc__)
        sys.exit(1)
    if a[0] == "fetch":
        opts = dict(zip(a[4::2], a[5::2]))
        fetch(a[1], a[2], a[3], opts.get("--s2"), opts.get("--swid"))
    else:
        build(a[1], a[2])
