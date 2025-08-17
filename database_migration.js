const { Pool } = require('pg');
require('dotenv').config();

const pool = new Pool({
  user: process.env.DB_USER,
  host: process.env.DB_HOST,
  database: process.env.DB_NAME,
  password: process.env.DB_PASSWORD,
  port: process.env.DB_PORT,
});

async function runMigrations() {
  const client = await pool.connect();
  
  try {
    console.log('🚀 Démarrage des migrations de base de données...');

    // Migration 1: Table utilisateurs
    await client.query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        email VARCHAR(255) UNIQUE NOT NULL,
        password VARCHAR(255) NOT NULL,
        first_name VARCHAR(100) NOT NULL,
        last_name VARCHAR(100) NOT NULL,
        role VARCHAR(20) DEFAULT 'user',
        two_factor_enabled BOOLEAN DEFAULT FALSE,
        two_factor_secret VARCHAR(32),
        two_factor_temp_secret VARCHAR(32),
        phone_number VARCHAR(20),
        avatar_url TEXT,
        email_verified BOOLEAN DEFAULT FALSE,
        email_verification_token VARCHAR(255),
        password_reset_token VARCHAR(255),
        password_reset_expires TIMESTAMP,
        last_login TIMESTAMP,
        login_attempts INTEGER DEFAULT 0,
        locked_until TIMESTAMP,
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW()
      )
    `);
    console.log('✅ Table users créée');

    // Migration 2: Table donations
    await client.query(`
      CREATE TABLE IF NOT EXISTS donations (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        amount DECIMAL(15,2) NOT NULL,
        currency VARCHAR(10) NOT NULL,
        status VARCHAR(20) DEFAULT 'pending',
        payment_method VARCHAR(50),
        payment_processor VARCHAR(50), -- stripe, paypal, crypto
        transaction_id VARCHAR(255),
        stripe_payment_intent_id VARCHAR(255),
        crypto_wallet_address VARCHAR(255),
        crypto_transaction_hash VARCHAR(255),
        message TEXT,
        is_anonymous BOOLEAN DEFAULT FALSE,
        campaign_id INTEGER,
        fee_amount DECIMAL(10,2) DEFAULT 0,
        net_amount DECIMAL(15,2),
        receipt_url TEXT,
        tax_deductible BOOLEAN DEFAULT TRUE,
        created_at TIMESTAMP DEFAULT NOW(),
        confirmed_at TIMESTAMP,
        updated_at TIMESTAMP DEFAULT NOW()
      )
    `);
    console.log('✅ Table donations créée');

    // Migration 3: Table campaigns (campagnes de collecte)
    await client.query(`
      CREATE TABLE IF NOT EXISTS campaigns (
        id SERIAL PRIMARY KEY,
        title VARCHAR(255) NOT NULL,
        description TEXT,
        goal_amount DECIMAL(15,2),
        current_amount DECIMAL(15,2) DEFAULT 0,
        currency VARCHAR(10) DEFAULT 'EUR',
        image_url TEXT,
        status VARCHAR(20) DEFAULT 'active', -- active, paused, completed, cancelled
        start_date TIMESTAMP DEFAULT NOW(),
        end_date TIMESTAMP,
        created_by INTEGER REFERENCES users(id),
        category VARCHAR(100),
        tags TEXT[],
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW()
      )
    `);
    console.log('✅ Table campaigns créée');

    // Migration 4: Table audit_logs (logs de sécurité)
    await client.query(`
      CREATE TABLE IF NOT EXISTS audit_logs (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        action VARCHAR(100) NOT NULL,
        resource_type VARCHAR(50),
        resource_id INTEGER,
        details JSONB,
        ip_address INET,
        user_agent TEXT,
        session_id VARCHAR(255),
        created_at TIMESTAMP DEFAULT NOW()
      )
    `);
    console.log('✅ Table audit_logs créée');

    // Migration 5: Table wallets (portefeuilles)
    await client.query(`
      CREATE TABLE IF NOT EXISTS wallets (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        wallet_type VARCHAR(20) NOT NULL, -- platform, crypto
        currency VARCHAR(10) NOT NULL,
        balance DECIMAL(18,8) DEFAULT 0,
        wallet_address VARCHAR(255),
        private_key_encrypted TEXT,
        is_active BOOLEAN DEFAULT TRUE,
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW(),
        UNIQUE(user_id, currency, wallet_type)
      )
    `);
    console.log('✅ Table wallets créée');

    // Migration 6: Table transactions (historique des transactions)
    await client.query(`
      CREATE TABLE IF NOT EXISTS transactions (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        wallet_id INTEGER REFERENCES wallets(id) ON DELETE CASCADE,
        type VARCHAR(20) NOT NULL, -- deposit, withdrawal, donation, refund
        amount DECIMAL(18,8) NOT NULL,
        currency VARCHAR(10) NOT NULL,
        fee DECIMAL(18,8) DEFAULT 0,
        status VARCHAR(20) DEFAULT 'pending',
        external_transaction_id VARCHAR(255),
        blockchain_hash VARCHAR(255),
        description TEXT,
        metadata JSONB,
        created_at TIMESTAMP DEFAULT NOW(),
        processed_at TIMESTAMP
      )
    `);
    console.log('✅ Table transactions créée');

    // Migration 7: Table notifications
    await client.query(`
      CREATE TABLE IF NOT EXISTS notifications (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        type VARCHAR(50) NOT NULL, -- email, sms, push, in_app
        title VARCHAR(255) NOT NULL,
        message TEXT,
        is_read BOOLEAN DEFAULT FALSE,
        metadata JSONB,
        created_at TIMESTAMP DEFAULT NOW(),
        read_at TIMESTAMP
      )
    `);
    console.log('✅ Table notifications créée');

    // Migration 8: Table settings (paramètres système)
    await client.query(`
      CREATE TABLE IF NOT EXISTS settings (
        id SERIAL PRIMARY KEY,
        key VARCHAR(100) UNIQUE NOT NULL,
        value JSONB,
        description TEXT,
        is_public BOOLEAN DEFAULT FALSE,
        updated_by INTEGER REFERENCES users(id),
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW()
      )
    `);
    console.log('✅ Table settings créée');

    // Migration 9: Table api_keys (clés API)
    await client.query(`
      CREATE TABLE IF NOT EXISTS api_keys (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        key_hash VARCHAR(255) UNIQUE NOT NULL,
        name VARCHAR(100),
        permissions TEXT[],
        last_used_at TIMESTAMP,
        expires_at TIMESTAMP,
        is_active BOOLEAN DEFAULT TRUE,
        created_at TIMESTAMP DEFAULT NOW()
      )
    `);
    console.log('✅ Table api_keys créée');

    // Migration 10: Index pour optimisation des performances
    await client.query('CREATE INDEX IF NOT EXISTS idx_users_email ON users(email)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_donations_user_id ON donations(user_id)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_donations_status ON donations(status)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_donations_created_at ON donations(created_at)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_transactions_user_id ON transactions(user_id)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_transactions_created_at ON transactions(created_at)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_audit_logs_user_id ON audit_logs(user_id)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_notifications_user_id ON notifications(user_id)');
    await client.query('CREATE INDEX IF NOT EXISTS idx_wallets_user_id ON wallets(user_id)');
    console.log('✅ Index créés');

    // Migration 11: Triggers pour updated_at automatique
    await client.query(`
      CREATE OR REPLACE FUNCTION update_updated_at_column()
      RETURNS TRIGGER AS $
      BEGIN
          NEW.updated_at = NOW();
          RETURN NEW;
      END;
      $ language 'plpgsql'
    `);

    const tablesWithUpdatedAt = ['users', 'donations', 'campaigns', 'wallets', 'settings'];
    
    for (const table of tablesWithUpdatedAt) {
      await client.query(`
        DROP TRIGGER IF EXISTS update_${table}_updated_at ON ${table};
        CREATE TRIGGER update_${table}_updated_at 
        BEFORE UPDATE ON ${table} 
        FOR EACH ROW EXECUTE PROCEDURE update_updated_at_column()
      `);
    }
    console.log('✅ Triggers updated_at créés');

    // Migration 12: Données de configuration par défaut
    await client.query(`
      INSERT INTO settings (key, value, description, is_public) VALUES
      ('platform_name', '"DonationFlow"', 'Nom de la plateforme', true),
      ('default_currency', '"EUR"', 'Devise par défaut', true),
      ('min_donation_amount', '5.00', 'Montant minimum de don', true),
      ('max_donation_amount', '50000.00', 'Montant maximum de don', true),
      ('platform_fee_percentage', '2.5', 'Pourcentage de frais de plateforme', false),
      ('crypto_enabled', 'true', 'Support des cryptomonnaies activé', true),
      ('two_factor_required', 'false', 'Authentification 2FA obligatoire', false),
      ('email_notifications_enabled', 'true', 'Notifications email activées', false),
      ('sms_notifications_enabled', 'false', 'Notifications SMS activées', false),
      ('maintenance_mode', 'false', 'Mode maintenance', false)
      ON CONFLICT (key) DO NOTHING
    `);
    console.log('✅ Configuration par défaut insérée');

    // Migration 13: Créer un administrateur par défaut
    const bcrypt = require('bcrypt');
    const adminPassword = await bcrypt.hash('Admin123!@#', 12);
    
    await client.query(`
      INSERT INTO users (email, password, first_name, last_name, role, email_verified)
      VALUES ('admin@donationflow.com', $1, 'Admin', 'System', 'admin', true)
      ON CONFLICT (email) DO NOTHING
    `, [adminPassword]);
    console.log('✅ Compte administrateur créé (admin@donationflow.com / Admin123!@#)');

    console.log('🎉 Toutes les migrations ont été exécutées avec succès !');
    
  } catch (error) {
    console.error('❌ Erreur lors des migrations:', error);
    throw error;
  } finally {
    client.release();
  }
}

// Fonction pour supprimer toutes les tables (DANGER!)
async function dropAllTables() {
  const client = await pool.connect();
  
  try {
    console.log('⚠️ SUPPRESSION DE TOUTES LES TABLES...');
    
    await client.query('DROP TABLE IF EXISTS api_keys CASCADE');
    await client.query('DROP TABLE IF EXISTS notifications CASCADE');
    await client.query('DROP TABLE IF EXISTS transactions CASCADE');
    await client.query('DROP TABLE IF EXISTS wallets CASCADE');
    await client.query('DROP TABLE IF EXISTS audit_logs CASCADE');
    await client.query('DROP TABLE IF EXISTS donations CASCADE');
    await client.query('DROP TABLE IF EXISTS campaigns CASCADE');
    await client.query('DROP TABLE IF EXISTS settings CASCADE');
    await client.query('DROP TABLE IF EXISTS users CASCADE');
    await client.query('DROP FUNCTION IF EXISTS update_updated_at_column() CASCADE');
    
    console.log('🗑️ Toutes les tables ont été supprimées');
    
  } catch (error) {
    console.error('❌ Erreur lors de la suppression:', error);
    throw error;
  } finally {
    client.release();
  }
}

// Script principal
async function main() {
  const command = process.argv[2];
  
  try {
    if (command === 'drop') {
      await dropAllTables();
    }
    
    await runMigrations();
    
  } catch (error) {
    console.error('❌ Erreur fatale:', error);
    process.exit(1);
  } finally {
    await pool.end();
    console.log('🔌 Connexion à la base fermée');
  }
}

// Exécuter si appelé directement
if (require.main === module) {
  main();
}

module.exports = { runMigrations, dropAllTables };