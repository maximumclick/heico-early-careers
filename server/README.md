# HEICO Early Careers: storage server and Admin site

Receives questionnaire submissions from the public HEICO Early Careers page and serves the
password-protected HEICO Early Careers Admin site, where entries can be reviewed and deleted.

## Run
    npm install
    ADMIN_PASSWORD="a-long-unique-password" ALLOWED_ORIGIN="https://careers.example.com" node server.js

- Admin site: https://YOUR-SERVER/admin/
- Public page: open `API_BASE` near the top of the questionnaire script and set it to https://YOUR-SERVER
- Serve over HTTPS (the admin cookie is Secure). For local testing only: INSECURE_COOKIE=1
- Data (database and resumes) lives in ./data, or set DATA_DIR. Back it up and keep it off the web root.

## Before real students use it
- Host on HEICO-controlled infrastructure with HTTPS and backups.
- Have HEICO legal/IT review the privacy notice, consent text and retention period.
- Replace the single shared admin password with HEICO single sign-on if possible.
