# OpenBook implementation plan
1. Model the 24 requested tables, indexes and referential actions. Generate a fixed Alembic baseline against empty PostgreSQL. Exercise upgrades, downgrades and model drift checks.
2. Build the authentication boundary. Validate registration, protect writes, test verification, sessions and recovery against real Postgres, including negative cases.
3. Build Vite registration, login and email flows with a responsive shared shell. Wire cookie and CSRF handling to the API. Check TypeScript and component behavior.
4. Add profile, social graph, audience-aware feeds, private storage, discussions, notification preferences and moderation. Exercise authorization with multiple identities.
5. Integrate the social screens and account settings. Test interactions, production compilation and startup.
6. Package local Docker development and GitHub to Render deployment. Document configuration, test results, external prerequisites and operational limits.
