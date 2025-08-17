const nodemailer = require('nodemailer');
const sgMail = require('@sendgrid/mail');
const fs = require('fs').promises;
const path = require('path');
const handlebars = require('handlebars');
const winston = require('winston');

class EmailService {
  constructor() {
    this.transporter = null;
    this.usesSendGrid = !!process.env.SENDGRID_API_KEY;
    
    // Configuration SendGrid
    if (this.usesSendGrid) {
      sgMail.setApiKey(process.env.SENDGRID_API_KEY);
    } else {
      // Configuration SMTP classique
      this.transporter = nodemailer.createTransporter({
        service: process.env.EMAIL_SERVICE || 'gmail',
        auth: {
          user: process.env.EMAIL_USER,
          pass: process.env.EMAIL_PASS
        },
        tls: {
          rejectUnauthorized: false
        }
      });
    }

    this.logger = winston.createLogger({
      level: 'info',
      format: winston.format.json(),
      transports: [
        new winston.transports.File({ filename: 'logs/email.log' })
      ]
    });

    // Configuration des templates
    this.templatesPath = path.join(__dirname, '../templates/emails');
    this.compiledTemplates = new Map();
    
    this.initializeTemplates();
  }

  // Initialiser les templates Handlebars
  async initializeTemplates() {
    try {
      const templateFiles = [
        'welcome.hbs',
        'donation-confirmation.hbs',
        'donation-receipt.hbs',
        'password-reset.hbs',
        'email-verification.hbs',
        'two-factor-setup.hbs',
        'withdrawal-confirmation.hbs',
        'security-alert.hbs',
        'monthly-report.hbs',
        'campaign-update.hbs'
      ];

      for (const templateFile of templateFiles) {
        try {
          const templatePath = path.join(this.templatesPath, templateFile);
          const templateSource = await fs.readFile(templatePath, 'utf8');
          const templateName = templateFile.replace('.hbs', '');
          this.compiledTemplates.set(templateName, handlebars.compile(templateSource));
        } catch (error) {
          console.warn(`Template ${templateFile} non trouvé, création d'un template par défaut`);
          this.createDefaultTemplate(templateFile.replace('.hbs', ''));
        }
      }

      console.log('✅ Templates email initialisés');
    } catch (error) {
      console.error('❌ Erreur initialisation templates:', error.message);
    }
  }

  // Créer un template par défaut si le fichier n'existe pas
  createDefaultTemplate(templateName) {
    const defaultTemplates = {
      'welcome': `
        <h2>Bienvenue sur DonationFlow !</h2>
        <p>Bonjour {{firstName}},</p>
        <p>Merci de vous être inscrit sur notre plateforme de dons sécurisée.</p>
        <p>Votre compte a été créé avec succès. Vous pouvez maintenant commencer à faire des dons et suivre leur impact.</p>
        <a href="{{loginUrl}}" style="background: #667eea; color: white; padding: 12px 24px; text-decoration: none; border-radius: 5px;">
          Accéder à mon compte
        </a>
      `,
      'donation-confirmation': `
        <h2>Confirmation de votre don</h2>
        <p>Bonjour {{firstName}},</p>
        <p>Nous confirmons la réception de votre don de <strong>{{amount}} {{currency}}</strong>.</p>
        <p><strong>Référence :</strong> #{{donationId}}</p>
        <p><strong>Date :</strong> {{date}}</p>
        {{#if message}}<p><strong>Votre message :</strong> {{message}}</p>{{/if}}
        <p>Merci pour votre générosité !</p>
      `,
      'password-reset': `
        <h2>Réinitialisation de votre mot de passe</h2>
        <p>Bonjour {{firstName}},</p>
        <p>Vous avez demandé la réinitialisation de votre mot de passe.</p>
        <p>Cliquez sur le lien ci-dessous pour créer un nouveau mot de passe :</p>
        <a href="{{resetUrl}}" style="background: #667eea; color: white; padding: 12px 24px; text-decoration: none; border-radius: 5px;">
          Réinitialiser mon mot de passe
        </a>
        <p><small>Ce lien expire dans 1 heure.</small></p>
      `
    };

    if (defaultTemplates[templateName]) {
      this.compiledTemplates.set(templateName, handlebars.compile(defaultTemplates[templateName]));
    }
  }

  // Envoyer un email de bienvenue
  async sendWelcomeEmail(user) {
    try {
      const template = this.compiledTemplates.get('welcome');
      if (!template) {
        throw new Error('Template welcome non trouvé');
      }

      const html = template({
        firstName: user.first_name,
        lastName: user.last_name,
        email: user.email,
        loginUrl: `${process.env.FRONTEND_URL}/login`,
        supportEmail: process.env.SUPPORT_EMAIL || 'support@donationflow.com'
      });

      await this.sendEmail({
        to: user.email,
        subject: 'Bienvenue sur DonationFlow !',
        html,
        category: 'welcome'
      });

      this.logger.info('Email de bienvenue envoyé', { userId: user.id, email: user.email });
    } catch (error) {
      this.logger.error('Erreur envoi email bienvenue', { error: error.message, userId: user.id });
      throw error;
    }
  }

  // Envoyer confirmation de don
  async sendDonationConfirmation(user, donation) {
    try {
      const template = this.compiledTemplates.get('donation-confirmation');
      if (!template) {
        throw new Error('Template donation-confirmation non trouvé');
      }

      const html = template({
        firstName: user.first_name,
        amount: donation.amount.toFixed(2),
        currency: donation.currency,
        donationId: donation.id,
        date: new Date(donation.created_at).toLocaleDateString('fr-FR'),
        message: donation.message,
        receiptUrl: `${process.env.FRONTEND_URL}/receipts/${donation.id}`,
        dashboardUrl: `${process.env.FRONTEND_URL}/dashboard`
      });

      await this.sendEmail({
        to: user.email,
        subject: `Confirmation de don - ${donation.amount} ${donation.currency}`,
        html,
        category: 'donation-confirmation',
        attachments: donation.receiptPdf ? [{
          filename: `recu-don-${donation.id}.pdf`,
          content: donation.receiptPdf,
          type: 'application/pdf'
        }] : []
      });

      this.logger.info('Email confirmation don envoyé', { 
        userId: user.id, 
        donationId: donation.id,
        amount: donation.amount 
      });

    } catch (error) {
      this.logger.error('Erreur envoi confirmation don', { 
        error: error.message, 
        userId: user.id, 
        donationId: donation.id 
      });
      throw error;
    }
  }

  // Envoyer email de vérification
  async sendEmailVerification(user, verificationToken) {
    try {
      const template = this.compiledTemplates.get('email-verification');
      if (!template) {
        throw new Error('Template email-verification non trouvé');
      }

      const verificationUrl = `${process.env.FRONTEND_URL}/verify-email?token=${verificationToken}`;

      const html = template({
        firstName: user.first_name,
        verificationUrl,
        expirationHours: 24
      });

      await this.sendEmail({
        to: user.email,
        subject: 'Vérifiez votre adresse email - DonationFlow',
        html,
        category: 'email-verification'
      });

      this.logger.info('Email vérification envoyé', { userId: user.id, email: user.email });
    } catch (error) {
      this.logger.error('Erreur envoi vérification email', { error: error.message, userId: user.id });
      throw error;
    }
  }

  // Envoyer reset mot de passe
  async sendPasswordReset(user, resetToken) {
    try {
      const template = this.compiledTemplates.get('password-reset');
      if (!template) {
        throw new Error('Template password-reset non trouvé');
      }

      const resetUrl = `${process.env.FRONTEND_URL}/reset-password?token=${resetToken}`;

      const html = template({
        firstName: user.first_name,
        resetUrl,
        expirationMinutes: 60,
        supportEmail: process.env.SUPPORT_EMAIL || 'support@donationflow.com'
      });

      await this.sendEmail({
        to: user.email,
        subject: 'Réinitialisation de votre mot de passe',
        html,
        category: 'password-reset'
      });

      this.logger.info('Email reset password envoyé', { userId: user.id, email: user.email });
    } catch (error) {
      this.logger.error('Erreur envoi reset password', { error: error.message, userId: user.id });
      throw error;
    }
  }

  // Envoyer alerte de sécurité
  async sendSecurityAlert(user, alertType, details) {
    try {
      const template = this.compiledTemplates.get('security-alert');
      if (!template) {
        throw new Error('Template security-alert non trouvé');
      }

      const alertMessages = {
        'login_from_new_device': 'Nouvelle connexion depuis un appareil non reconnu',
        'password_changed': 'Mot de passe modifié',
        'two_factor_disabled': 'Authentification à deux facteurs désactivée',
        'suspicious_activity': 'Activité suspecte détectée',
        'large_withdrawal': 'Retrait important effectué'
      };

      const html = template({
        firstName: user.first_name,
        alertType: alertMessages[alertType] || alertType,
        details,
        timestamp: new Date().toLocaleString('fr-FR'),
        accountUrl: `${process.env.FRONTEND_URL}/account/security`,
        supportEmail: process.env.SUPPORT_EMAIL || 'support@donationflow.com'
      });

      await this.sendEmail({
        to: user.email,
        subject: '🔒 Alerte de sécurité - DonationFlow',
        html,
        category: 'security-alert',
        priority: 'high'
      });

      this.logger.warn('Alerte sécurité envoyée', { 
        userId: user.id, 
        alertType, 
        details 
      });

    } catch (error) {
      this.logger.error('Erreur envoi alerte sécurité', { 
        error: error.message, 
        userId: user.id, 
        alertType 
      });
      throw error;
    }
  }

  // Envoyer rapport mensuel
  async sendMonthlyReport(user, reportData) {
    try {
      const template = this.compiledTemplates.get('monthly-report');
      if (!template) {
        throw new Error('Template monthly-report non trouvé');
      }

      const html = template({
        firstName: user.first_name,
        month: reportData.month,
        year: reportData.year,
        totalDonated: reportData.totalDonated.toFixed(2),
        donationCount: reportData.donationCount,
        impactMetrics: reportData.impactMetrics,
        topCampaigns: reportData.topCampaigns,
        dashboardUrl: `${process.env.FRONTEND_URL}/dashboard`,
        unsubscribeUrl: `${process.env.FRONTEND_URL}/unsubscribe?token=${user.unsubscribeToken}`
      });

      await this.sendEmail({
        to: user.email,
        subject: `Votre rapport mensuel - ${reportData.month} ${reportData.year}`,
        html,
        category: 'monthly-report'
      });

      this.logger.info('Rapport mensuel envoyé', { 
        userId: user.id, 
        month: reportData.month,
        year: reportData.year 
      });

    } catch (error) {
      this.logger.error('Erreur envoi rapport mensuel', { 
        error: error.message, 
        userId: user.id 
      });
      throw error;
    }
  }

  // Fonction générique d'envoi d'email
  async sendEmail({ to, subject, html, text, category, priority = 'normal', attachments = [] }) {
    try {
      const emailData = {
        to,
        from: {
          email: process.env.FROM_EMAIL || 'noreply@donationflow.com',
          name: 'DonationFlow'
        },
        subject,
        html,
        text: text || this.extractTextFromHtml(html),
        categories: [category],
        customArgs: {
          category,
          priority,
          timestamp: new Date().toISOString()
        }
      };

      if (attachments.length > 0) {
        emailData.attachments = attachments;
      }

      if (this.usesSendGrid) {
        // Envoi via SendGrid
        await sgMail.send(emailData);
      } else {
        // Envoi via SMTP
        await this.transporter.sendMail({
          from: `"DonationFlow" <${process.env.EMAIL_USER}>`,
          to,
          subject,
          html,
          text: emailData.text,
          attachments
        });
      }

      this.logger.info('Email envoyé avec succès', { 
        to, 
        subject, 
        category, 
        priority 
      });

      return { success: true, messageId: Date.now().toString() };

    } catch (error) {
      this.logger.error('Erreur envoi email', { 
        error: error.message, 
        to, 
        subject, 
        category 
      });
      throw error;
    }
  }

  // Envoyer des emails en lot (newsletter, etc.)
  async sendBulkEmails(recipients, { subject, html, text, category }) {
    try {
      const batchSize = 100; // Traiter par lots de 100
      const results = [];

      for (let i = 0; i < recipients.length; i += batchSize) {
        const batch = recipients.slice(i, i + batchSize);
        
        const batchPromises = batch.map(recipient => 
          this.sendEmail({
            to: recipient.email,
            subject: this.personalizeContent(subject, recipient),
            html: this.personalizeContent(html, recipient),
            text: text ? this.personalizeContent(text, recipient) : undefined,
            category: `bulk-${category}`
          }).catch(error => ({
            error: error.message,
            recipient: recipient.email
          }))
        );

        const batchResults = await Promise.all(batchPromises);
        results.push(...batchResults);

        // Pause entre les lots pour éviter le rate limiting
        if (i + batchSize < recipients.length) {
          await new Promise(resolve => setTimeout(resolve, 1000));
        }
      }

      const successCount = results.filter(r => !r.error).length;
      const errorCount = results.filter(r => r.error).length;

      this.logger.info('Envoi en lot terminé', { 
        total: recipients.length,
        success: successCount,
        errors: errorCount,
        category 
      });

      return {
        total: recipients.length,
        success: successCount,
        errors: errorCount,
        results
      };

    } catch (error) {
      this.logger.error('Erreur envoi en lot', { error: error.message, category });
      throw error;
    }
  }

  // Personnaliser le contenu avec les données du destinataire
  personalizeContent(content, recipient) {
    return content
      .replace(/{{firstName}}/g, recipient.firstName || '')
      .replace(/{{lastName}}/g, recipient.lastName || '')
      .replace(/{{email}}/g, recipient.email || '');
  }

  // Extraire le texte d'un HTML pour la version text
  extractTextFromHtml(html) {
    return html
      .replace(/<[^>]*>/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .trim();
  }

  // Vérifier la validité d'une adresse email
  validateEmail(email) {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return emailRegex.test(email);
  }

  // Obtenir les statistiques d'envoi
  async getEmailStats(startDate, endDate) {
    try {
      // Cette fonction nécessiterait une intégration avec l'API SendGrid
      // ou une base de données pour tracker les statistiques
      
      return {
        sent: 0,
        delivered: 0,
        opened: 0,
        clicked: 0,
        bounced: 0,
        unsubscribed: 0,
        period: { startDate, endDate }
      };
    } catch (error) {
      this.logger.error('Erreur récupération stats email', { error: error.message });
      throw error;
    }
  }

  // Tester la configuration email
  async testConnection() {
    try {
      if (this.usesSendGrid) {
        // Test SendGrid
        await sgMail.send({
          to: process.env.TEST_EMAIL || process.env.EMAIL_USER,
          from: process.env.FROM_EMAIL || 'noreply@donationflow.com',
          subject: 'Test de connexion DonationFlow',
          html: '<p>Test de configuration email réussi !</p>'
        });
      } else {
        // Test SMTP
        await this.transporter.verify();
      }

      console.log('✅ Configuration email testée avec succès');
      return { success: true };
    } catch (error) {
      console.error('❌ Erreur test email:', error.message);
      return { success: false, error: error.message };
    }
  }
}

module.exports = EmailService;