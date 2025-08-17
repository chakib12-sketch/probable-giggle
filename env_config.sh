# Configuration Serveur
PORT=3000
NODE_ENV=production
FRONTEND_URL=http://localhost:3000

# JWT Secret (générer avec: openssl rand -hex 32)
JWT_SECRET=your_super_secret_jwt_key_here_32_chars_minimum

# Configuration PostgreSQL
DB_HOST=localhost
DB_PORT=5432
DB_NAME=donationflow
DB_USER=postgres
DB_PASSWORD=your_db_password

# Configuration Stripe
STRIPE_PUBLIC_KEY=pk_test_your_stripe_public_key
STRIPE_SECRET_KEY=sk_test_your_stripe_secret_key
STRIPE_WEBHOOK_SECRET=whsec_your_webhook_secret

# Configuration Email (Gmail/SendGrid)
EMAIL_USER=your-email@gmail.com
EMAIL_PASS=your-app-specific-password
SENDGRID_API_KEY=SG.your_sendgrid_api_key

# Configuration Twilio (SMS)
TWILIO_ACCOUNT_SID=your_twilio_account_sid
TWILIO_AUTH_TOKEN=your_twilio_auth_token
TWILIO_PHONE_NUMBER=+1234567890

# Configuration Backup S3 (optionnel)
AWS_ACCESS_KEY_ID=your_aws_access_key
AWS_SECRET_ACCESS_KEY=your_aws_secret_key
AWS_REGION=eu-west-1
S3_BACKUP_BUCKET=donationflow-backups

# Configuration Redis (optionnel pour cache)
REDIS_URL=redis://localhost:6379

# Configuration Sentry (monitoring erreurs)
SENTRY_DSN=https://your-sentry-dsn@sentry.io/project-id