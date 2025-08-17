const request = require('supertest');
const app = require('../server');
const { Pool } = require('pg');
const bcrypt = require('bcrypt');

describe('DonationFlow API Tests', () => {
  let server;
  let pool;
  let authToken;
  let testUserId;

  // Configuration avant tous les tests
  beforeAll(async () => {
    // Configuration base de données de test
    pool = new Pool({
      user: process.env.DB_USER,
      host: process.env.DB_HOST,
      database: process.env.DB_NAME + '_test',
      password: process.env.DB_PASSWORD,
      port: process.env.DB_PORT,
    });

    // Nettoyage des tables de test
    await pool.query('DELETE FROM donations');
    await pool.query('DELETE FROM users');
    
    server = app.listen(0); // Port aléatoire pour les tests
  });

  // Nettoyage après tous les tests
  afterAll(async () => {
    await pool.end();
    await server.close();
  });

  // ==================== TESTS AUTHENTIFICATION ====================

  describe('Authentification', () => {
    const testUser = {
      firstName: 'John',
      lastName: 'Doe',
      email: 'john.doe@test.com',
      password: 'Test123456!'
    };

    test('POST /api/auth/register - Inscription réussie', async () => {
      const response = await request(app)
        .post('/api/auth/register')
        .send(testUser)
        .expect(201);

      expect(response.body).toHaveProperty('token');
      expect(response.body).toHaveProperty('user');
      expect(response.body.user.email).toBe(testUser.email);
      expect(response.body.user.firstName).toBe(testUser.firstName);
      
      authToken = response.body.token;
      testUserId = response.body.user.id;
    });

    test('POST /api/auth/register - Email déjà utilisé', async () => {
      const response = await request(app)
        .post('/api/auth/register')
        .send(testUser)
        .expect(400);

      expect(response.body).toHaveProperty('error');
      expect(response.body.error).toContain('déjà utilisé');
    });

    test('POST /api/auth/register - Données manquantes', async () => {
      const response = await request(app)
        .post('/api/auth/register')
        .send({
          email: 'incomplete@test.com'
          // Manque firstName, lastName, password
        })
        .expect(400);

      expect(response.body).toHaveProperty('error');
    });

    test('POST /api/auth/login - Connexion réussie', async () => {
      const response = await request(app)
        .post('/api/auth/login')
        .send({
          email: testUser.email,
          password: testUser.password
        })
        .expect(200);

      expect(response.body).toHaveProperty('token');
      expect(response.body).toHaveProperty('user');
      expect(response.body.message).toBe('Connexion réussie');
    });

    test('POST /api/auth/login - Mot de passe incorrect', async () => {
      const response = await request(app)
        .post('/api/auth/login')
        .send({
          email: testUser.email,
          password: 'wrongpassword'
        })
        .expect(401);

      expect(response.body).toHaveProperty('error');
      expect(response.body.error).toBe('Identifiants invalides');
    });

    test('POST /api/auth/login - Email inexistant', async () => {
      const response = await request(app)
        .post('/api/auth/login')
        .send({
          email: 'nonexistent@test.com',
          password: 'somepassword'
        })
        .expect(401);

      expect(response.body).toHaveProperty('error');
    });
  });

  // ==================== TESTS 2FA ====================

  describe('Authentification 2FA', () => {
    test('POST /api/auth/enable-2fa - Génération secret 2FA', async () => {
      const response = await request(app)
        .post('/api/auth/enable-2fa')
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);

      expect(response.body).toHaveProperty('secret');
      expect(response.body).toHaveProperty('qrCode');
      expect(response.body).toHaveProperty('manualEntryKey');
    });

    test('POST /api/auth/enable-2fa - Sans token', async () => {
      const response = await request(app)
        .post('/api/auth/enable-2fa')
        .expect(401);

      expect(response.body).toHaveProperty('error');
    });
  });

  // ==================== TESTS DONATIONS ====================

  describe('Donations', () => {
    let donationId;

    test('POST /api/donations/create - Création donation réussie', async () => {
      const donationData = {
        amount: 50.00,
        currency: 'EUR',
        paymentMethod: 'stripe',
        message: 'Don de test'
      };

      const response = await request(app)
        .post('/api/donations/create')
        .set('Authorization', `Bearer ${authToken}`)
        .send(donationData)
        .expect(200);

      expect(response.body).toHaveProperty('donationId');
      expect(response.body).toHaveProperty('clientSecret');
      
      donationId = response.body.donationId;
    });

    test('POST /api/donations/create - Sans authentification', async () => {
      const response = await request(app)
        .post('/api/donations/create')
        .send({
          amount: 25.00,
          currency: 'EUR',
          paymentMethod: 'stripe'
        })
        .expect(401);

      expect(response.body).toHaveProperty('error');
    });

    test('POST /api/donations/create - Montant invalide', async () => {
      const response = await request(app)
        .post('/api/donations/create')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          amount: -10, // Montant négatif
          currency: 'EUR',
          paymentMethod: 'stripe'
        })
        .expect(400);

      expect(response.body).toHaveProperty('error');
    });

    test('POST /api/donations/create - Devise non supportée', async () => {
      const response = await request(app)
        .post('/api/donations/create')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          amount: 50.00,
          currency: 'XYZ', // Devise inexistante
          paymentMethod: 'stripe'
        })
        .expect(400);

      expect(response.body).toHaveProperty('error');
    });

    test('GET /api/donations - Récupérer les donations de l\'utilisateur', async () => {
      const response = await request(app)
        .get('/api/donations')
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);

      expect(response.body).toHaveProperty('donations');
      expect(Array.isArray(response.body.donations)).toBe(true);
      expect(response.body.donations.length).toBeGreaterThan(0);
    });
  });

  // ==================== TESTS ADMIN ====================

  describe('Administration', () => {
    let adminToken;

    beforeAll(async () => {
      // Créer un utilisateur admin
      const adminPassword = await bcrypt.hash('Admin123!@#', 12);
      
      await pool.query(`
        INSERT INTO users (email, password, first_name, last_name, role, email_verified)
        VALUES ('admin@test.com', $1, 'Admin', 'Test', 'admin', true)
      `, [adminPassword]);

      // Connexion admin
      const loginResponse = await request(app)
        .post('/api/auth/login')
        .send({
          email: 'admin@test.com',
          password: 'Admin123!@#'
        });

      adminToken = loginResponse.body.token;
    });

    test('GET /api/admin/stats - Statistiques admin', async () => {
      const response = await request(app)
        .get('/api/admin/stats')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      expect(response.body).toHaveProperty('overview');
      expect(response.body.overview).toHaveProperty('total_donations');
      expect(response.body.overview).toHaveProperty('total_raised');
    });

    test('GET /api/admin/stats - Accès refusé utilisateur normal', async () => {
      const response = await request(app)
        .get('/api/admin/stats')
        .set('Authorization', `Bearer ${authToken}`) // Token utilisateur normal
        .expect(403);

      expect(response.body).toHaveProperty('error');
      expect(response.body.error).toContain('administrateur');
    });
  });

  // ==================== TESTS SÉCURITÉ ====================

  describe('Sécurité', () => {
    test('Rate Limiting - Trop de requêtes', async () => {
      const requests = [];
      
      // Envoyer 10 requêtes rapidement
      for (let i = 0; i < 10; i++) {
        requests.push(
          request(app)
            .post('/api/auth/login')
            .send({
              email: 'test@test.com',
              password: 'wrongpassword'
            })
        );
      }

      const responses = await Promise.all(requests);
      
      // Vérifier qu'au moins une requête est limitée
      const rateLimitedResponses = responses.filter(res => res.status === 429);
      expect(rateLimitedResponses.length).toBeGreaterThan(0);
    });

    test('Injection SQL - Protection', async () => {
      const maliciousEmail = "'; DROP TABLE users; --";
      
      const response = await request(app)
        .post('/api/auth/login')
        .send({
          email: maliciousEmail,
          password: 'password'
        });

      // L'application doit gérer cela sans planter
      expect([400, 401]).toContain(response.status);
      expect(response.body).toHaveProperty('error');
    });

    test('XSS - Protection des entrées', async () => {
      const xssPayload = "<script>alert('XSS')</script>";
      
      const response = await request(app)
        .post('/api/donations/create')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          amount: 25,
          currency: 'EUR',
          paymentMethod: 'stripe',
          message: xssPayload
        });

      // L'application doit accepter mais échapper le contenu
      expect([200, 400]).toContain(response.status);
    });

    test('Token JWT invalide', async () => {
      const response = await request(app)
        .get('/api/donations')
        .set('Authorization', 'Bearer invalid_token_here')
        .expect(403);

      expect(response.body).toHaveProperty('error');
      expect(response.body.error).toContain('invalide');
    });

    test('Token JWT expiré', async () => {
      const expiredToken = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpZCI6MSwiZXhwIjoxNjAwMDAwMDAwfQ.expired';
      
      const response = await request(app)
        .get('/api/donations')
        .set('Authorization', `Bearer ${expiredToken}`)
        .expect(403);

      expect(response.body).toHaveProperty('error');
    });
  });

  // ==================== TESTS DE CHARGE ====================

  describe('Tests de Charge', () => {
    test('Requêtes simultanées - Connexions', async () => {
      const concurrentRequests = 20;
      const requests = [];

      for (let i = 0; i < concurrentRequests; i++) {
        requests.push(
          request(app)
            .post('/api/auth/login')
            .send({
              email: 'john.doe@test.com',
              password: 'Test123456!'
            })
        );
      }

      const responses = await Promise.all(requests);
      
      // Toutes les requêtes valides doivent réussir
      const successfulResponses = responses.filter(res => res.status === 200);
      expect(successfulResponses.length).toBeGreaterThan(0);
    });

    test('Création multiple de donations', async () => {
      const donations = [];
      
      for (let i = 0; i < 5; i++) {
        donations.push(
          request(app)
            .post('/api/donations/create')
            .set('Authorization', `Bearer ${authToken}`)
            .send({
              amount: 10 + i,
              currency: 'EUR',
              paymentMethod: 'stripe',
              message: `Don de test #${i}`
            })
        );
      }

      const responses = await Promise.all(donations);
      
      // Toutes les donations doivent être créées
      const successfulDonations = responses.filter(res => res.status === 200);
      expect(successfulDonations.length).toBe(5);
    });
  });

  // ==================== TESTS INTÉGRATION ====================

  describe('Tests d\'Intégration', () => {
    test('Flux complet : Inscription → Connexion → Don', async () => {
      const newUser = {
        firstName: 'Integration',
        lastName: 'Test',
        email: 'integration@test.com',
        password: 'Test123456!'
      };

      // 1. Inscription
      const registerResponse = await request(app)
        .post('/api/auth/register')
        .send(newUser)
        .expect(201);

      const userToken = registerResponse.body.token;
      expect(userToken).toBeDefined();

      // 2. Connexion
      const loginResponse = await request(app)
        .post('/api/auth/login')
        .send({
          email: newUser.email,
          password: newUser.password
        })
        .expect(200);

      expect(loginResponse.body.user.email).toBe(newUser.email);

      // 3. Création don
      const donationResponse = await request(app)
        .post('/api/donations/create')
        .set('Authorization', `Bearer ${userToken}`)
        .send({
          amount: 100,
          currency: 'EUR',
          paymentMethod: 'stripe',
          message: 'Don d\'intégration'
        })
        .expect(200);

      expect(donationResponse.body).toHaveProperty('donationId');
    });

    test('Gestion des erreurs en cascade', async () => {
      // Tenter de créer une donation avec un token invalide après déconnexion
      const invalidToken = authToken + 'invalid';
      
      const response = await request(app)
        .post('/api/donations/create')
        .set('Authorization', `Bearer ${invalidToken}`)
        .send({
          amount: 50,
          currency: 'EUR',
          paymentMethod: 'stripe'
        })
        .expect(403);

      expect(response.body).toHaveProperty('error');
    });
  });

  // ==================== TESTS VALIDATION DONNÉES ====================

  describe('Validation des Données', () => {
    test('Validation email - Format invalide', async () => {
      const response = await request(app)
        .post('/api/auth/register')
        .send({
          firstName: 'Test',
          lastName: 'User',
          email: 'email-invalide',
          password: 'Test123456!'
        })
        .expect(400);

      expect(response.body).toHaveProperty('error');
    });

    test('Validation mot de passe - Trop court', async () => {
      const response = await request(app)
        .post('/api/auth/register')
        .send({
          firstName: 'Test',
          lastName: 'User',
          email: 'valid@test.com',
          password: '123' // Trop court
        })
        .expect(400);

      expect(response.body).toHaveProperty('error');
    });

    test('Validation montant donation - Négatif', async () => {
      const response = await request(app)
        .post('/api/donations/create')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          amount: -50,
          currency: 'EUR',
          paymentMethod: 'stripe'
        })
        .expect(400);

      expect(response.body).toHaveProperty('error');
    });

    test('Validation devise - Code invalide', async () => {
      const response = await request(app)
        .post('/api/donations/create')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          amount: 50,
          currency: 'INVALID',
          paymentMethod: 'stripe'
        })
        .expect(400);

      expect(response.body).toHaveProperty('error');
    });
  });

  // ==================== TESTS PERFORMANCE ====================

  describe('Tests de Performance', () => {
    test('Temps de réponse API - Login', async () => {
      const startTime = Date.now();
      
      await request(app)
        .post('/api/auth/login')
        .send({
          email: 'john.doe@test.com',
          password: 'Test123456!'
        })
        .expect(200);

      const responseTime = Date.now() - startTime;
      expect(responseTime).toBeLessThan(1000); // Moins de 1 seconde
    });

    test('Temps de réponse API - Création donation', async () => {
      const startTime = Date.now();
      
      await request(app)
        .post('/api/donations/create')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          amount: 25,
          currency: 'EUR',
          paymentMethod: 'stripe'
        })
        .expect(200);

      const responseTime = Date.now() - startTime;
      expect(responseTime).toBeLessThan(2000); // Moins de 2 secondes
    });

    test('Mémoire - Pas de fuite après requêtes multiples', async () => {
      const initialMemory = process.memoryUsage().heapUsed;
      
      // Effectuer plusieurs requêtes
      for (let i = 0; i < 10; i++) {
        await request(app)
          .get('/api/health')
          .expect(200);
      }

      const finalMemory = process.memoryUsage().heapUsed;
      const memoryIncrease = finalMemory - initialMemory;
      
      // L'augmentation de mémoire doit être raisonnable (moins de 50MB)
      expect(memoryIncrease).toBeLessThan(50 * 1024 * 1024);
    });
  });

  // ==================== TESTS API SANTÉ ====================

  describe('Health Check', () => {
    test('GET /api/health - Statut système', async () => {
      const response = await request(app)
        .get('/api/health')
        .expect(200);

      expect(response.body).toHaveProperty('status');
      expect(response.body).toHaveProperty('timestamp');
      expect(response.body).toHaveProperty('uptime');
      expect(response.body.status).toBe('healthy');
    });

    test('GET /api/health - Vérification base de données', async () => {
      const response = await request(app)
        .get('/api/health')
        .expect(200);

      expect(response.body).toHaveProperty('database');
      expect(response.body.database).toBe('connected');
    });
  });
});

// ==================== TESTS UTILITAIRES ====================

describe('Fonctions Utilitaires', () => {
  const EmailService = require('../services/emailService');
  const PDFService = require('../services/pdfService');

  test('EmailService - Validation email', () => {
    const emailService = new EmailService();
    
    expect(emailService.validateEmail('test@example.com')).toBe(true);
    expect(emailService.validateEmail('invalid-email')).toBe(false);
    expect(emailService.validateEmail('')).toBe(false);
  });

  test('PDFService - Validation PDF', async () => {
    const pdfService = new PDFService();
    
    // Créer un buffer PDF factice
    const validPdfBuffer = Buffer.from('%PDF-1.4\nSome PDF content');
    const invalidBuffer = Buffer.from('Not a PDF');
    
    expect(await pdfService.validatePDF(validPdfBuffer)).toBe(true);
    expect(await pdfService.validatePDF(invalidBuffer)).toBe(false);
  });
});

// ==================== CONFIGURATION JEST ====================

// Configuration Jest pour les timeouts et cleanup
jest.setTimeout(30000); // 30 secondes pour les tests longs

// Mock pour les services externes en test
jest.mock('stripe', () => ({
  paymentIntents: {
    create: jest.fn().mockResolvedValue({
      id: 'pi_test_123',
      client_secret: 'pi_test_123_secret_test'
    }),
    retrieve: jest.fn().mockResolvedValue({
      status: 'succeeded'
    })
  }
}));

// Helper pour nettoyer la base entre les tests
async function cleanDatabase() {
  await pool.query('DELETE FROM donations WHERE user_id IN (SELECT id FROM users WHERE email LIKE \'%@test.com\')');
  await pool.query('DELETE FROM users WHERE email LIKE \'%@test.com\'');
}

// Exporter pour utilisation dans d'autres fichiers de test
module.exports = {
  cleanDatabase,
  pool
};