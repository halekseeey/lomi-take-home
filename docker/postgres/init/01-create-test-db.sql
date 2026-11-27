-- Runs once, when the Postgres data directory is first initialised.
-- Integration tests (packages/db and later apps) use this database, never "lomi".
CREATE DATABASE lomi_test;
