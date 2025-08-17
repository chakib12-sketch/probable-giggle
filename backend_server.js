const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
const speakeasy = require('speakeasy');
const QRCode = require('qrcode');
const nodemailer = require('nodemailer');
const PDFDocument = require('pdfkit');
const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
const { Pool } = require('pg');
const winston = require('winston');
const cron = require('node-cron');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3000;

// Configuration PostgreSQL
const pool = new Pool({
  user: process.env.DB_USER,
  host: process.env.DB_HOST,
  database: process.env.DB_NAME,
  password: process.env.DB_PASSWORD,
  port: process.env.DB_PORT,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false
});

// Configuration Winston Logger
const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.errors({ stack: true }),
    winston.format.json()
  ),
  defaultMeta: { service: 'donationflow-api' },
  transports: [
    new winston.transports.File({ filename: 'logs/error.log', level: 'error' }),
    new winston.transports.File({ filename: 'logs/combined.log' }),
    new winston.transports.Console({
      format: winston.format.simple()
    })
  ],
});

// Configuration Email
const emailTransporter = nodemailer.createTransporter({
  service: 'gmail',
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS
  }
});

// Middlewares de sécurité
app.use(helmet());
app.use(cors({
  origin: process.env.FRONTEND_URL || 'http://localhost:3000',
  credentials: true
}));

// Rate Limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100, // limite à 100 requêtes par IP
  message: {
    error: 'Trop de requêtes, veuillez réessayer plus tard'
  },
  standardHeaders: true,
  legacyHeaders: false,
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5, // limite à 5 tentatives de connexion par IP
  skipSuccessfulRequests: true,
});

app.use(limiter);
app.use('/api/auth', authLimiter);
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// Middleware d'authentification JWT
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ error: 'Token d\'accès requis' });
  }

  jwt.verify(token, process.env.JWT_SECRET, (err, user) => {
    if (err) {
      logger.warn('Token invalide utilisé', { ip: req.ip, error: err.message });
      return res.status(403).json({ error: 'Token invalide' });
    }
    req.user = user;
    next();
  });
};

// Middleware admin
const requireAdmin = (req, res, next) => {
  if (req.user.role !== 'admin') {
    logger.warn('Accès admin refusé', { userId: req.user.id, ip: req.ip });
    return res.status(403).json({ error: 'Accès administrateur requis' });
  }
  next();
};

// ==================== ROUTES D'AUTHENTIFICATION ====================

// Inscription
app.post('/api/auth/register', async (req, res) => {
  try {
    const { email, password, firstName, lastName } = req.body;

    // Validation
    if (!email || !password || !firstName || !lastName) {
      return res.status(400).json({ error: 'Tous les champs sont requis' });
    }

    // Vérifier si l'utilisateur existe déjà
    const existingUser = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
    if (existingUser.rows.length > 0) {
      return res.status(400).json({ error: 'Cet email est déjà utilisé' });
    }

    // Hasher le mot de passe
    const saltRounds = 12;
    const hashedPassword = await bcrypt.hash(password, saltRounds);

    // Créer l'utilisateur
    const result = await pool.query(
      'INSERT INTO users (email, password, first_name, last_name, role, created_at) VALUES ($1, $2, $3, $4, $5, NOW()) RETURNING id, email, first_name, last_name, role',
      [email, hashedPassword, firstName, lastName, 'user']
    );

    const user = result.rows[0];
    
    // Générer le token JWT
    const token = jwt.sign(
      { id: user.id, email: user.email, role: user.role },
      process.env.JWT_SECRET,
      { expiresIn: '24h' }
    );

    logger.info('Nouvel utilisateur créé', { userId: user.id, email: user.email });

    res.status(201).json({
      message: 'Compte créé avec succès',
      user: {
        id: user.id,
        email: user.email,
        firstName: user.first_name,
        lastName: user.last_name,
        role: user.role
      },
      token
    });

  } catch (error) {
    logger.error('Erreur lors de l\'inscription', { error: error.message, stack: error.stack });
    res.status(500).json({ error: 'Erreur interne du serveur' });
  }
});

// Connexion
app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password, twoFactorCode } = req.body;

    // Validation
    if (!email || !password) {
      return res.status(400).json({ error: 'Email et mot de passe requis' });
    }

    // Vérifier l'utilisateur
    const result = await pool.query('SELECT * FROM users WHERE email = $1', [email]);
    if (result.rows.length === 0) {
      logger.warn('Tentative de connexion avec email inexistant', { email, ip: req.ip });
      return res.status(401).json({ error: 'Identifiants invalides' });
    }

    const user = result.rows[0];

    // Vérifier le mot de passe
    const validPassword = await bcrypt.compare(password, user.password);
    if (!validPassword) {
      logger.warn('Tentative de connexion avec mot de passe incorrect', { userId: user.id, ip: req.ip });
      return res.status(401).json({ error: 'Identifiants invalides' });
    }

    // Vérifier 2FA si activé
    if (user.two_factor_enabled) {
      if (!twoFactorCode) {
        return res.status(200).json({ requiresTwoFactor: true });
      }

      const verified = speakeasy.totp.verify({
        secret: user.two_factor_secret,
        encoding: 'base32',
        token: twoFactorCode,
        window: 2
      });

      if (!verified) {
        logger.warn('Code 2FA incorrect', { userId: user.id, ip: req.ip });
        return res.status(401).json({ error: 'Code de vérification invalide' });
      }
    }

    // Générer le token JWT
    const token = jwt.sign(
      { id: user.id, email: user.email, role: user.role },
      process.env.JWT_SECRET,
      { expiresIn: '24h' }
    );

    // Mettre à jour la dernière connexion
    await pool.query('UPDATE users SET last_login = NOW() WHERE id = $1', [user.id]);

    logger.info('Connexion réussie', { userId: user.id, email: user.email });

    res.json({
      message: 'Connexion réussie',
      user: {
        id: user.id,
        email: user.email,
        firstName: user.first_name,
        lastName: user.last_name,
        role: user.role,
        twoFactorEnabled: user.two_factor_enabled
      },
      token
    });

  } catch (error) {
    logger.error('Erreur lors de la connexion', { error: error.message, stack: error.stack });
    res.status(500).json({ error: 'Erreur interne du serveur' });
  }
});

// ==================== 2FA ROUTES ====================

// Activer 2FA
app.post('/api/auth/enable-2fa', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    
    // Générer un secret pour 2FA
    const secret = speakeasy.generateSecret({
      name: `DonationFlow (${req.user.email})`,
      issuer: 'DonationFlow'
    });

    // Générer QR Code
    const qrCodeUrl = await QRCode.toDataURL(secret.otpauth_url);

    // Sauvegarder le secret temporairement
    await pool.query(
      'UPDATE users SET two_factor_temp_secret = $1 WHERE id = $2',
      [secret.base32, userId]
    );

    logger.info('2FA secret généré', { userId });

    res.json({
      secret: secret.base32,
      qrCode: qrCodeUrl,
      manualEntryKey: secret.base32
    });

  } catch (error) {
    logger.error('Erreur lors de la génération 2FA', { error: error.message, userId: req.user.id });
    res.status(500).json({ error: 'Erreur interne du serveur' });
  }
});

// Vérifier et confirmer 2FA
app.post('/api/auth/verify-2fa', authenticateToken, async (req, res) => {
  try {
    const { token } = req.body;
    const userId = req.user.id;

    if (!token) {
      return res.status(400).json({ error: 'Code de vérification requis' });
    }

    // Récupérer le secret temporaire
    const result = await pool.query('SELECT two_factor_temp_secret FROM users WHERE id = $1', [userId]);
    const tempSecret = result.rows[0]?.two_factor_temp_secret;

    if (!tempSecret) {
      return res.status(400).json({ error: 'Aucun secret 2FA en attente' });
    }

    // Vérifier le code
    const verified = speakeasy.totp.verify({
      secret: tempSecret,
      encoding: 'base32',
      token: token,
      window: 2
    });

    if (!verified) {
      logger.warn('Vérification 2FA échouée', { userId });
      return res.status(401).json({ error: 'Code de vérification invalide' });
    }

    // Activer 2FA définitivement
    await pool.query(
      'UPDATE users SET two_factor_enabled = true, two_factor_secret = $1, two_factor_temp_secret = NULL WHERE id = $2',
      [tempSecret, userId]
    );

    logger.info('2FA activé avec succès', { userId });

    res.json({ message: '2FA activé avec succès' });

  } catch (error) {
    logger.error('Erreur lors de la vérification 2FA', { error: error.message, userId: req.user.id });
    res.status(500).json({ error: 'Erreur interne du serveur' });
  }
});

// ==================== ROUTES DE DONATION ====================

// Créer une donation avec Stripe
app.post('/api/donations/create', authenticateToken, async (req, res) => {
  try {
    const { amount, currency, paymentMethod, message } = req.body;
    const userId = req.user.id;

    // Validation
    if (!amount || amount <= 0) {
      return res.status(400).json({ error: 'Montant invalide' });
    }

    if (!currency || !['EUR', 'USD'].includes(currency)) {
      return res.status(400).json({ error: 'Devise non supportée' });
    }

    // Créer une intention de paiement Stripe
    const paymentIntent = await stripe.paymentIntents.create({
      amount: Math.round(amount * 100), // Stripe utilise les centimes
      currency: currency.toLowerCase(),
      metadata: {
        userId: userId.toString(),
        platform: 'DonationFlow'
      }
    });

    // Sauvegarder la donation en base
    const donationResult = await pool.query(
      'INSERT INTO donations (user_id, amount, currency, status, payment_method, message, stripe_payment_intent_id, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW()) RETURNING id',
      [userId, amount, currency, 'pending', paymentMethod, message, paymentIntent.id]
    );

    const donationId = donationResult.rows[0].id;

    logger.info('Donation créée', { donationId, userId, amount, currency });

    res.json({
      donationId,
      clientSecret: paymentIntent.client_secret,
      paymentIntentId: paymentIntent.id
    });

  } catch (error) {
    logger.error('Erreur lors de la création de donation', { error: error.message, userId: req.user.id });
    res.status(500).json({ error: 'Erreur lors de la création de la donation' });
  }
});

// Confirmer une donation
app.post('/api/donations/:id/confirm', authenticateToken, async (req, res) => {
  try {
    const donationId = req.params.id;
    const userId = req.user.id;

    // Vérifier que la donation appartient à l'utilisateur
    const donationResult = await pool.query(
      'SELECT * FROM donations WHERE id = $1 AND user_id = $2',
      [donationId, userId]
    );

    if (donationResult.rows.length === 0) {
      return res.status(404).json({ error: 'Donation non trouvée' });
    }

    const donation = donationResult.rows[0];

    // Vérifier le statut du paiement Stripe
    const paymentIntent = await stripe.paymentIntents.retrieve(donation.stripe_payment_intent_id);

    if (paymentIntent.status === 'succeeded') {
      // Mettre à jour le statut de la donation
      await pool.query(
        'UPDATE donations SET status = $1, confirmed_at = NOW() WHERE id = $2',
        ['completed', donationId]
      );

      // Envoyer email de confirmation
      await sendDonationConfirmationEmail(req.user.email, donation);

      // Générer reçu PDF
      const receiptPdf = await generateDonationReceipt(donation, req.user);

      logger.info('Donation confirmée', { donationId, userId });

      res.json({
        message: 'Donation confirmée avec succès',
        receiptUrl: `/api/donations/${donationId}/receipt`
      });
    } else {
      res.status(400).json({ error: 'Paiement non confirmé' });
    }

  } catch (error) {
    logger.error('Erreur lors de la confirmation de donation', { error: error.message, donationId: req.params.id });
    res.status(500).json({ error: 'Erreur lors de la confirmation' });
  }
});

// ==================== FONCTIONS UTILITAIRES ====================

// Envoyer email de confirmation
async function sendDonationConfirmationEmail(email, donation) {
  const mailOptions = {
    from: process.env.EMAIL_USER,
    to: email,
    subject: 'Confirmation de votre don - DonationFlow',
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #667eea;">Merci pour votre généreux don !</h1>
        <p>Votre don de <strong>${donation.amount} ${donation.currency}</strong> a été traité avec succès.</p>
        <p><strong>Référence :</strong> #${donation.id}</p>
        <p><strong>Date :</strong> ${new Date(donation.created_at).toLocaleDateString('fr-FR')}</p>
        ${donation.message ? `<p><strong>Message :</strong> ${donation.message}</p>` : ''}
        <p>Votre reçu fiscal sera disponible dans votre espace personnel.</p>
        <p>Merci de nous faire confiance pour créer un impact positif !</p>
        <hr>
        <p style="font-size: 12px; color: #666;">DonationFlow - Plateforme sécurisée de dons</p>
      </div>
    `
  };

  try {
    await emailTransporter.sendMail(mailOptions);
    logger.info('Email de confirmation envoyé', { email, donationId: donation.id });
  } catch (error) {
    logger.error('Erreur envoi email', { error: error.message, email });
  }
}

// Générer reçu PDF
async function generateDonationReceipt(donation, user) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument();
      let buffers = [];
      
      doc.on('data', buffers.push.bind(buffers));
      doc.on('end', () => {
        const pdfData = Buffer.concat(buffers);
        resolve(pdfData);
      });

      // Contenu du PDF
      doc.fontSize(20).text('Reçu de Don', { align: 'center' });
      doc.moveDown();
      
      doc.fontSize(12);
      doc.text(`Référence : #${donation.id}`);
      doc.text(`Date : ${new Date(donation.created_at).toLocaleDateString('fr-FR')}`);
      doc.text(`Donateur : ${user.first_name} ${user.last_name}`);
      doc.text(`Email : ${user.email}`);
      doc.moveDown();
      
      doc.fontSize(16).text(`Montant : ${donation.amount} ${donation.currency}`, { align: 'center' });
      
      if (donation.message) {
        doc.moveDown();
        doc.fontSize(12).text(`Message : ${donation.message}`);
      }
      
      doc.moveDown();
      doc.text('Merci pour votre générosité !', { align: 'center' });
      
      doc.end();
      
    } catch (error) {
      reject(error);
    }
  });
}

// ==================== ROUTES ADMINISTRATEUR ====================

// Dashboard stats
app.get('/api/admin/stats', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const stats = await pool.query(`
      SELECT 
        COUNT(*) as total_donations,
        SUM(CASE WHEN status = 'completed' THEN amount ELSE 0 END) as total_raised,
        COUNT(DISTINCT user_id) as total_donors,
        AVG(CASE WHEN status = 'completed' THEN amount ELSE NULL END) as avg_donation
      FROM donations
    `);

    const monthlyStats = await pool.query(`
      SELECT 
        DATE_TRUNC('month', created_at) as month,
        COUNT(*) as donations_count,
        SUM(amount) as total_amount
      FROM donations 
      WHERE status = 'completed' 
        AND created_at >= NOW() - INTERVAL '12 months'
      GROUP BY month 
      ORDER BY month DESC
    `);

    logger.info('Stats admin consultées', { userId: req.user.id });

    res.json({
      overview: stats.rows[0],
      monthly: monthlyStats.rows
    });

  } catch (error) {
    logger.error('Erreur récupération stats admin', { error: error.message });
    res.status(500).json({ error: 'Erreur interne du serveur' });
  }
});

// ==================== BACKUP AUTOMATIQUE ====================

// Backup quotidien à 2h du matin
cron.schedule('0 2 * * *', async () => {
  try {
    logger.info('Démarrage backup automatique');
    
    // Ici vous pouvez ajouter votre logique de backup
    // Exemple : export PostgreSQL vers S3, etc.
    
    logger.info('Backup automatique terminé');
  } catch (error) {
    logger.error('Erreur backup automatique', { error: error.message });
  }
});

// Initialisation de la base de données
async function initDatabase() {
  try {
    // Création des tables si elles n'existent pas
    await pool.query(`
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
        last_login TIMESTAMP,
        created_at TIMESTAMP DEFAULT NOW()
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS donations (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id),
        amount DECIMAL(10,2) NOT NULL,
        currency VARCHAR(3) NOT NULL,
        status VARCHAR(20) DEFAULT 'pending',
        payment_method VARCHAR(50),
        message TEXT,
        stripe_payment_intent_id VARCHAR(255),
        created_at TIMESTAMP DEFAULT NOW(),
        confirmed_at TIMESTAMP
      )
    `);

    logger.info('Base de données initialisée');
  } catch (error) {
    logger.error('Erreur initialisation DB', { error: error.message });
    process.exit(1);
  }
}

// Démarrage du serveur
app.listen(PORT, async () => {
  await initDatabase();
  logger.info(`Serveur démarré sur le port ${PORT}`);
  console.log(`🚀 DonationFlow API démarrée sur http://localhost:${PORT}`);
});

module.exports = app;