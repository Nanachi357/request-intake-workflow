#!/bin/sh
set -eu
# Passwords are generated as hexadecimal strings by setup.mjs.
psql -v ON_ERROR_STOP=1 --username postgres <<SQL
CREATE USER n8n PASSWORD '$N8N_DB_PASSWORD';
CREATE DATABASE n8n OWNER n8n;
CREATE USER gitea PASSWORD '$GITEA_DB_PASSWORD';
CREATE DATABASE gitea OWNER gitea;
CREATE USER journal PASSWORD '$JOURNAL_DB_PASSWORD';
CREATE DATABASE journal OWNER journal;
SQL
psql -v ON_ERROR_STOP=1 --username postgres --dbname journal -f /schema.sql
