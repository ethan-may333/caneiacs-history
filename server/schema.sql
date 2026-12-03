-- League history database (PostgreSQL). Safe to run repeatedly.

CREATE TABLE IF NOT EXISTS managers (
  id              text PRIMARY KEY,           -- stable person id, e.g. "ethan"
  name            text NOT NULL,
  sleeper_user_id text UNIQUE,
  espn_owner_id   text UNIQUE,
  confirmed       boolean NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS players (           -- Sleeper players, refreshed daily
  id         text PRIMARY KEY,
  name       text NOT NULL,
  pos        text NOT NULL,
  nfl_team   text NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS seasons (
  year                 int PRIMARY KEY,
  platform             text NOT NULL CHECK (platform IN ('espn', 'sleeper')),
  source_league_id     text,
  league_name          text,
  status               text NOT NULL,         -- complete | in_season
  source_status        text,                  -- Sleeper's own status
  regular_season_weeks int NOT NULL,
  playoff_teams        int NOT NULL,
  scored_through       int,                   -- weeks Sleeper has finalized
  current_week         int,
  champion             text,
  runner_up            text,
  synced_at            timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS teams (
  team_key        text PRIMARY KEY,           -- e.g. sleeper2026-3, espn2024-7
  year            int NOT NULL REFERENCES seasons(year) ON DELETE CASCADE,
  source_owner_id text,
  owner_label     text,
  avatar          text,
  team_name       text NOT NULL,
  wins            int NOT NULL DEFAULT 0,
  losses          int NOT NULL DEFAULT 0,
  ties            int NOT NULL DEFAULT 0,
  pf              numeric(9,2) NOT NULL DEFAULT 0,
  pa              numeric(9,2) NOT NULL DEFAULT 0,
  seed            int,
  final_rank      int,
  division        text,
  adds            int NOT NULL DEFAULT 0,
  drops           int NOT NULL DEFAULT 0,
  trades          int NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS teams_year ON teams(year);

CREATE TABLE IF NOT EXISTS games (
  id      bigserial PRIMARY KEY,
  year    int NOT NULL REFERENCES seasons(year) ON DELETE CASCADE,
  seq     int NOT NULL,                       -- order within the season
  week    int NOT NULL,
  type    text NOT NULL CHECK (type IN ('regular', 'playoff', 'consolation')),
  final   boolean NOT NULL,
  a_team  text NOT NULL REFERENCES teams(team_key) ON DELETE CASCADE,
  a_score numeric(7,2) NOT NULL,
  b_team  text NOT NULL REFERENCES teams(team_key) ON DELETE CASCADE,
  b_score numeric(7,2) NOT NULL,
  UNIQUE (year, seq)
);

CREATE TABLE IF NOT EXISTS lineup_slots (
  game_id  bigint NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  team_key text NOT NULL,
  slot     int NOT NULL,                      -- display order
  name     text NOT NULL,
  pos      text NOT NULL,
  nfl_team text NOT NULL DEFAULT '',
  pts      numeric(6,2) NOT NULL,
  starter  boolean NOT NULL,
  PRIMARY KEY (game_id, team_key, slot)
);

CREATE TABLE IF NOT EXISTS schedule_remaining (  -- regular season games not final yet
  year    int NOT NULL REFERENCES seasons(year) ON DELETE CASCADE,
  week    int NOT NULL,
  a_team  text NOT NULL,
  b_team  text NOT NULL,
  started boolean NOT NULL,
  a_pts   numeric(7,2) NOT NULL DEFAULT 0,
  b_pts   numeric(7,2) NOT NULL DEFAULT 0,
  PRIMARY KEY (year, week, a_team)
);

CREATE TABLE IF NOT EXISTS draft_picks (
  year     int NOT NULL REFERENCES seasons(year) ON DELETE CASCADE,
  overall  int NOT NULL,
  round    int NOT NULL,
  pick     int,
  team_key text NOT NULL,
  keeper   boolean NOT NULL DEFAULT false,
  name     text NOT NULL,
  pos      text NOT NULL,
  nfl_team text NOT NULL DEFAULT '',
  PRIMARY KEY (year, overall)
);

CREATE TABLE IF NOT EXISTS trades (
  id    bigserial PRIMARY KEY,
  year  int NOT NULL REFERENCES seasons(year) ON DELETE CASCADE,
  seq   int NOT NULL,
  week  int NOT NULL,
  UNIQUE (year, seq)
);

CREATE TABLE IF NOT EXISTS trade_items (
  trade_id bigint NOT NULL REFERENCES trades(id) ON DELETE CASCADE,
  team_key text NOT NULL,                     -- the team that received it
  item     text NOT NULL
);

CREATE TABLE IF NOT EXISTS playoff_race (      -- computed after each sync
  year        int PRIMARY KEY REFERENCES seasons(year) ON DELETE CASCADE,
  result      jsonb NOT NULL,
  computed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sync_state (
  key        text PRIMARY KEY,
  value      text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS what_if (           -- median/average game + random schedules, computed after each sync
  year        int PRIMARY KEY REFERENCES seasons(year) ON DELETE CASCADE,
  result      jsonb NOT NULL,
  computed_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE lineup_slots ADD COLUMN IF NOT EXISTS player_id text;

-- Sleeper's weekly projections (unofficial), kept for every week a Sleeper season has played.
-- Not tied to seasons: a season is rewritten on every sync, these are fetched once a week.
CREATE TABLE IF NOT EXISTS projections (
  year      int NOT NULL,
  week      int NOT NULL,
  player_id text NOT NULL,
  pts       numeric(6,2) NOT NULL,
  nfl_team  text NOT NULL DEFAULT '',
  PRIMARY KEY (year, week, player_id)
);
CREATE TABLE IF NOT EXISTS projection_weeks (
  year       int NOT NULL,
  week       int NOT NULL,
  fetched_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (year, week)
);

-- Playoff, bye and title odds as they stood after each regular season week.
CREATE TABLE IF NOT EXISTS race_history (
  year   int NOT NULL,
  week   int NOT NULL,
  result jsonb NOT NULL,
  PRIMARY KEY (year, week)
);

-- The week being played: projected and live win chances, and the shotgun forecast.
CREATE TABLE IF NOT EXISTS live_week (
  year        int PRIMARY KEY,
  result      jsonb NOT NULL,
  computed_at timestamptz NOT NULL DEFAULT now()
);
