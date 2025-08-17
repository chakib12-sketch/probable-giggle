const PDFDocument = require('pdfkit');
const fs = require('fs').promises;
const path = require('path');
const QRCode = require('qrcode');
const winston = require('winston');

class PDFService {
  constructor() {
    this.logger = winston.createLogger({
      level: 'info',
      format: winston.format.json(),
      transports: [
        new winston.transports.File({ filename: 'logs/pdf.log' })
      ]
    });

    this.assetsPath = path.join(__dirname, '../assets');
    this.tempPath = path.join(__dirname, '../temp');
    
    // Configuration par défaut pour l'organisation
    this.organizationInfo = {
      name: 'DonationFlow',
      address: '123 Rue de la République',
      postalCode: '75001',
      city: 'Paris',
      country: 'France',
      phone: '+33 1 23 45 67 89',
      email: 'contact@donationflow.com',
      website: 'https://donationflow.com',
      siret: '12345678901234',
      rna: 'W751234567' // Numéro RNA si association
    };

    this.ensureTempDirectory();
  }

  // Créer le répertoire temporaire si nécessaire
  async ensureTempDirectory() {
    try {
      await fs.mkdir(this.tempPath, { recursive: true });
    } catch (error) {
      console.error('Erreur création répertoire temp:', error.message);
    }
  }

  // Générer un reçu fiscal de don
  async generateDonationReceipt(donation, donor, options = {}) {
    return new Promise(async (resolve, reject) => {
      try {
        const doc = new PDFDocument({
          size: 'A4',
          margin: 50,
          info: {
            Title: `Reçu fiscal - Don ${donation.id}`,
            Author: this.organizationInfo.name,
            Subject: 'Reçu fiscal de don',
            Creator: 'DonationFlow PDF Service',
            Producer: 'DonationFlow',
            CreationDate: new Date(),
            ModDate: new Date()
          }
        });

        let buffers = [];
        doc.on('data', buffers.push.bind(buffers));
        doc.on('end', () => {
          const pdfData = Buffer.concat(buffers);
          resolve(pdfData);
        });

        // Header avec logo et informations de l'organisation
        await this.addHeader(doc, donation);
        
        // Titre principal
        doc.fontSize(24)
           .font('Helvetica-Bold')
           .fillColor('#2c3e50')
           .text('REÇU FISCAL', { align: 'center' });
        
        doc.fontSize(14)
           .fillColor('#7f8c8d')
           .text(`Art. 200-5 bis et 238 bis du Code Général des Impôts`, { align: 'center' });

        doc.moveDown(2);

        // Informations du don
        await this.addDonationInfo(doc, donation, donor);
        
        // Section légale
        this.addLegalSection(doc);
        
        // QR Code de vérification
        await this.addVerificationQR(doc, donation);
        
        // Footer
        this.addFooter(doc, donation);

        doc.end();

        this.logger.info('Reçu fiscal généré', { 
          donationId: donation.id, 
          donorId: donor.id,
          amount: donation.amount 
        });

      } catch (error) {
        this.logger.error('Erreur génération reçu', { 
          error: error.message,
          donationId: donation.id 
        });
        reject(error);
      }
    });
  }

  // Ajouter le header avec logo
  async addHeader(doc, donation) {
    try {
      // Logo (si disponible)
      const logoPath = path.join(this.assetsPath, 'logo.png');
      try {
        await fs.access(logoPath);
        doc.image(logoPath, 50, 50, { width: 100 });
      } catch (error) {
        // Logo par défaut avec texte
        doc.fontSize(20)
           .font('Helvetica-Bold')
           .fillColor('#667eea')
           .text('💎 DonationFlow', 50, 50);
      }

      // Informations organisation (côté droit)
      const rightX = 350;
      doc.fontSize(10)
         .font('Helvetica')
         .fillColor('#2c3e50')
         .text(this.organizationInfo.name, rightX, 50)
         .text(this.organizationInfo.address, rightX)
         .text(`${this.organizationInfo.postalCode} ${this.organizationInfo.city}`, rightX)
         .text(this.organizationInfo.country, rightX)
         .text(`SIRET: ${this.organizationInfo.siret}`, rightX)
         .text(`Email: ${this.organizationInfo.email}`, rightX);

      // Numéro de reçu et date
      doc.fontSize(12)
         .font('Helvetica-Bold')
         .text(`Reçu N° ${donation.id}-${new Date().getFullYear()}`, rightX, 130)
         .text(`Date: ${new Date(donation.created_at).toLocaleDateString('fr-FR')}`, rightX);

      doc.moveDown(3);
    } catch (error) {
      console.error('Erreur ajout header:', error.message);
    }
  }

  // Ajouter les informations du don
  async addDonationInfo(doc, donation, donor) {
    const startY = doc.y + 20;
    
    // Cadre pour les informations du donateur
    doc.rect(50, startY, 500, 120)
       .stroke('#bdc3c7');

    doc.fontSize(14)
       .font('Helvetica-Bold')
       .fillColor('#2c3e50')
       .text('BÉNÉFICIAIRE DU DON', 60, startY + 10);

    doc.fontSize(11)
       .font('Helvetica')
       .text(`${this.organizationInfo.name}`, 60, startY + 35)
       .text(`${this.organizationInfo.address}`, 60)
       .text(`${this.organizationInfo.postalCode} ${this.organizationInfo.city}`, 60)
       .text(`SIRET: ${this.organizationInfo.siret}`, 60);

    // Informations du donateur
    doc.fontSize(14)
       .font('Helvetica-Bold')
       .fillColor('#2c3e50')
       .text('DONATEUR', 300, startY + 10);

    const donorName = `${donor.first_name} ${donor.last_name}`;
    doc.fontSize(11)
       .font('Helvetica')
       .text(donorName, 300, startY + 35)
       .text(donor.email, 300);

    // Si adresse disponible
    if (donor.address) {
      doc.text(donor.address, 300);
      if (donor.postal_code && donor.city) {
        doc.text(`${donor.postal_code} ${donor.city}`, 300);
      }
    }

    doc.moveDown(3);

    // Détails du don
    const donY = doc.y + 20;
    doc.rect(50, donY, 500, 100)
       .stroke('#bdc3c7');

    doc.fontSize(16)
       .font('Helvetica-Bold')
       .fillColor('#27ae60')
       .text('DÉTAILS DU DON', 60, donY + 15);

    doc.fontSize(20)
       .text(`${donation.amount.toFixed(2)} ${donation.currency}`, 60, donY + 40);

    doc.fontSize(11)
       .font('Helvetica')
       .fillColor('#2c3e50')
       .text(`Date du don: ${new Date(donation.created_at).toLocaleDateString('fr-FR')}`, 60, donY + 70)
       .text(`Mode de paiement: ${this.getPaymentMethodLabel(donation.payment_method)}`, 300, donY + 70);

    if (donation.message) {
      doc.fontSize(10)
         .fillColor('#7f8c8d')
         .text(`Message: ${donation.message}`, 60, donY + 85);
    }

    doc.moveDown(3);
  }

  // Ajouter la section légale
  addLegalSection(doc) {
    const legalY = doc.y + 20;
    
    doc.fontSize(12)
       .font('Helvetica-Bold')
       .fillColor('#c0392b')
       .text('IMPORTANT - DÉDUCTION FISCALE', 50, legalY);

    const legalText = `Ce reçu vous permet de bénéficier d'une déduction fiscale correspondant à 66% du montant de votre don, dans la limite de 20% de votre revenu imposable.

Pour les entreprises assujetties à l'impôt sur les sociétés, la réduction d'impôt est de 60% du montant du don, dans la limite de 5‰ du chiffre d'affaires.

Conformément à la loi, ce reçu fiscal doit être conservé et pourra vous être demandé par l'administration fiscale.`;

    doc.fontSize(9)
       .font('Helvetica')
       .fillColor('#2c3e50')
       .text(legalText, 50, legalY + 25, {
         width: 500,
         align: 'justify',
         lineGap: 2
       });

    doc.moveDown(2);
  }

  // Ajouter QR Code de vérification
  async addVerificationQR(doc, donation) {
    try {
      const verificationUrl = `${process.env.FRONTEND_URL}/verify-receipt/${donation.id}`;
      const qrCodeBuffer = await QRCode.toBuffer(verificationUrl, {
        width: 100,
        margin: 1
      });

      const tempQRPath = path.join(this.tempPath, `qr-${donation.id}.png`);
      await fs.writeFile(tempQRPath, qrCodeBuffer);

      const qrY = doc.y + 20;
      doc.image(tempQRPath, 450, qrY, { width: 80 });

      doc.fontSize(8)
         .fillColor('#7f8c8d')
         .text('Vérification en ligne', 450, qrY + 90, { width: 80, align: 'center' });

      // Nettoyer le fichier temporaire
      setTimeout(async () => {
        try {
          await fs.unlink(tempQRPath);
        } catch (error) {
          // Ignore l'erreur si le fichier n'existe plus
        }
      }, 5000);

    } catch (error) {
      console.error('Erreur génération QR Code:', error.message);
    }
  }

  // Ajouter le footer
  addFooter(doc, donation) {
    const pageHeight = doc.page.height;
    const footerY = pageHeight - 100;

    // Ligne de séparation
    doc.moveTo(50, footerY)
       .lineTo(550, footerY)
       .stroke('#bdc3c7');

    // Informations légales
    doc.fontSize(8)
       .fillColor('#7f8c8d')
       .text(`Document généré automatiquement le ${new Date().toLocaleDateString('fr-FR')} à ${new Date().toLocaleTimeString('fr-FR')}`, 50, footerY + 10)
       .text(`${this.organizationInfo.name} - ${this.organizationInfo.website}`, 50, footerY + 25)
       .text('Ce document est valable sans signature conformément à la réglementation en vigueur.', 50, footerY + 40);

    // Hash de vérification
    const verificationHash = this.generateVerificationHash(donation);
    doc.fontSize(7)
       .text(`Hash de vérification: ${verificationHash}`, 50, footerY + 60);
  }

  // Générer un rapport financier mensuel
  async generateMonthlyReport(reportData, organization = null) {
    return new Promise(async (resolve, reject) => {
      try {
        const doc = new PDFDocument({
          size: 'A4',
          margin: 40,
          info: {
            Title: `Rapport Mensuel - ${reportData.month}/${reportData.year}`,
            Author: organization?.name || this.organizationInfo.name,
            Subject: 'Rapport financier mensuel',
            Creator: 'DonationFlow PDF Service'
          }
        });

        let buffers = [];
        doc.on('data', buffers.push.bind(buffers));
        doc.on('end', () => {
          const pdfData = Buffer.concat(buffers);
          resolve(pdfData);
        });

        // Page de couverture
        await this.addReportCover(doc, reportData);
        
        // Nouvelle page pour le contenu
        doc.addPage();
        
        // Résumé exécutif
        this.addExecutiveSummary(doc, reportData);
        
        // Graphiques et statistiques
        await this.addReportCharts(doc, reportData);
        
        // Détail des transactions
        this.addTransactionDetails(doc, reportData);
        
        // Annexes
        this.addReportAnnexes(doc, reportData);

        doc.end();

        this.logger.info('Rapport mensuel généré', { 
          month: reportData.month,
          year: reportData.year,
          totalAmount: reportData.totalAmount 
        });

      } catch (error) {
        this.logger.error('Erreur génération rapport', { error: error.message });
        reject(error);
      }
    });
  }

  // Page de couverture du rapport
  async addReportCover(doc, reportData) {
    // Fond coloré
    doc.rect(0, 0, doc.page.width, doc.page.height)
       .fill('#667eea');

    // Logo et titre
    doc.fillColor('white')
       .fontSize(36)
       .font('Helvetica-Bold')
       .text('RAPPORT MENSUEL', 50, 150, { align: 'center' });

    doc.fontSize(24)
       .text(`${reportData.month} ${reportData.year}`, 50, 200, { align: 'center' });

    // Statistiques principales en blanc
    const statsY = 300;
    doc.fontSize(18)
       .text('RÉSULTATS CLÉS', 50, statsY, { align: 'center' });

    doc.fontSize(48)
       .text(`€${reportData.totalAmount?.toLocaleString() || '0'}`, 50, statsY + 50, { align: 'center' });
    
    doc.fontSize(14)
       .text('Total collecté ce mois', 50, statsY + 110, { align: 'center' });

    doc.fontSize(32)
       .text(`${reportData.donationCount || 0}`, 50, statsY + 150, { align: 'center' });
    
    doc.fontSize(14)
       .text('Dons reçus', 50, statsY + 190, { align: 'center' });

    // Footer de couverture
    doc.fontSize(10)
       .text(`Généré le ${new Date().toLocaleDateString('fr-FR')}`, 50, doc.page.height - 100, { align: 'center' })
       .text(`${this.organizationInfo.name}`, 50, doc.page.height - 80, { align: 'center' });
  }

  // Résumé exécutif
  addExecutiveSummary(doc, reportData) {
    doc.fillColor('#2c3e50')
       .fontSize(20)
       .font('Helvetica-Bold')
       .text('RÉSUMÉ EXÉCUTIF', 40, 50);

    const summaryText = `Ce rapport présente les performances de collecte de fonds pour le mois de ${reportData.month} ${reportData.year}.
    
Durant cette période, nous avons collecté un total de €${reportData.totalAmount?.toFixed(2) || '0.00'} grâce à ${reportData.donationCount || 0} donations.

La donation moyenne s'élève à €${reportData.averageDonation?.toFixed(2) || '0.00'}, ce qui représente une ${reportData.growthRate > 0 ? 'augmentation' : 'diminution'} de ${Math.abs(reportData.growthRate || 0).toFixed(1)}% par rapport au mois précédent.`;

    doc.fontSize(11)
       .font('Helvetica')
       .text(summaryText, 40, 90, {
         width: 520,
         align: 'justify',
         lineGap: 3
       });

    doc.moveDown(2);
  }

  // Ajouter graphiques et charts (version simplifiée avec des barres ASCII)
  async addReportCharts(doc, reportData) {
    doc.fontSize(16)
       .font('Helvetica-Bold')
       .text('ANALYSE DES PERFORMANCES', 40, doc.y + 20);

    // Graphique simple en barres
    if (reportData.dailyData && reportData.dailyData.length > 0) {
      const chartY = doc.y + 30;
      const chartWidth = 500;
      const chartHeight = 200;
      const maxAmount = Math.max(...reportData.dailyData.map(d => d.amount));

      // Axes
      doc.moveTo(40, chartY + chartHeight)
         .lineTo(40 + chartWidth, chartY + chartHeight)
         .stroke('#2c3e50');

      doc.moveTo(40, chartY)
         .lineTo(40, chartY + chartHeight)
         .stroke('#2c3e50');

      // Barres
      reportData.dailyData.forEach((day, index) => {
        const barWidth = chartWidth / reportData.dailyData.length - 5;
        const barHeight = (day.amount / maxAmount) * (chartHeight - 20);
        const x = 45 + index * (barWidth + 5);
        const y = chartY + chartHeight - barHeight - 10;

        doc.rect(x, y, barWidth, barHeight)
           .fill('#667eea');

        // Étiquettes
        doc.fontSize(8)
           .fillColor('#2c3e50')
           .text(day.day.toString(), x, chartY + chartHeight + 5, { width: barWidth, align: 'center' });
      });

      doc.moveDown(15);
    }
  }

  // Détails des transactions
  addTransactionDetails(doc, reportData) {
    doc.fontSize(16)
       .font('Helvetica-Bold')
       .fillColor('#2c3e50')
       .text('DÉTAIL DES TRANSACTIONS', 40, doc.y + 20);

    if (reportData.transactions && reportData.transactions.length > 0) {
      // En-têtes du tableau
      const tableY = doc.y + 30;
      const colWidths = [80, 100, 80, 80, 160];
      const headers = ['Date', 'Montant', 'Devise', 'Méthode', 'Référence'];
      
      let currentX = 40;
      headers.forEach((header, index) => {
        doc.fontSize(10)
           .font('Helvetica-Bold')
           .text(header, currentX, tableY, { width: colWidths[index] });
        currentX += colWidths[index];
      });

      // Ligne de séparation
      doc.moveTo(40, tableY + 15)
         .lineTo(540, tableY + 15)
         .stroke('#bdc3c7');

      // Données
      let currentY = tableY + 25;
      reportData.transactions.slice(0, 20).forEach((transaction, index) => {
        if (currentY > doc.page.height - 100) {
          doc.addPage();
          currentY = 50;
        }

        currentX = 40;
        const rowData = [
          new Date(transaction.date).toLocaleDateString('fr-FR'),
          `€${transaction.amount.toFixed(2)}`,
          transaction.currency || 'EUR',
          this.getPaymentMethodLabel(transaction.paymentMethod),
          `#${transaction.id}`
        ];

        doc.fontSize(9)
           .font('Helvetica')
           .fillColor('#2c3e50');

        rowData.forEach((data, index) => {
          doc.text(data, currentX, currentY, { width: colWidths[index] });
          currentX += colWidths[index];
        });

        currentY += 15;

        // Ligne alternée
        if (index % 2 === 1) {
          doc.rect(40, currentY - 12, 500, 12)
             .fill('#f8f9fa');
        }
      });
    }

    doc.moveDown(3);
  }

  // Annexes du rapport
  addReportAnnexes(doc, reportData) {
    doc.addPage();
    
    doc.fontSize(16)
       .font('Helvetica-Bold')
       .fillColor('#2c3e50')
       .text('ANNEXES', 40, 50);

    // Méthodologie
    doc.fontSize(12)
       .font('Helvetica-Bold')
       .text('MÉTHODOLOGIE', 40, 90);

    const methodology = `Ce rapport est généré automatiquement à partir des données de la plateforme DonationFlow.
    
Les montants incluent tous les dons confirmés et traités durant la période considérée.
Les frais de traitement et commissions sont déduits des montants nets présentés.
Les données sont mises à jour en temps réel et reflètent l'état au moment de la génération du rapport.`;

    doc.fontSize(10)
       .font('Helvetica')
       .text(methodology, 40, 110, {
         width: 520,
         align: 'justify',
         lineGap: 2
       });

    // Contact et support
    doc.fontSize(12)
       .font('Helvetica-Bold')
       .text('CONTACT & SUPPORT', 40, 200);

    doc.fontSize(10)
       .font('Helvetica')
       .text(`Email: ${this.organizationInfo.email}`, 40, 220)
       .text(`Téléphone: ${this.organizationInfo.phone}`, 40, 235)
       .text(`Site web: ${this.organizationInfo.website}`, 40, 250);
  }

  // Générer un certificat de don pour gros donateurs
  async generateDonationCertificate(donation, donor) {
    return new Promise(async (resolve, reject) => {
      try {
        const doc = new PDFDocument({
          size: 'A4',
          layout: 'landscape',
          margin: 50
        });

        let buffers = [];
        doc.on('data', buffers.push.bind(buffers));
        doc.on('end', () => resolve(Buffer.concat(buffers)));

        // Fond décoratif
        doc.rect(0, 0, doc.page.width, doc.page.height)
           .fill('#f8f9fa');

        // Bordure décorative
        doc.rect(30, 30, doc.page.width - 60, doc.page.height - 60)
           .stroke('#667eea')
           .lineWidth(3);

        // Titre principal
        doc.fontSize(36)
           .font('Helvetica-Bold')
           .fillColor('#2c3e50')
           .text('CERTIFICAT DE RECONNAISSANCE', 60, 120, { align: 'center' });

        // Texte de remerciement
        const donorName = `${donor.first_name} ${donor.last_name}`;
        doc.fontSize(18)
           .font('Helvetica')
           .text(`Ce certificat est décerné à`, 60, 200, { align: 'center' });

        doc.fontSize(32)
           .font('Helvetica-Bold')
           .fillColor('#667eea')
           .text(donorName, 60, 230, { align: 'center' });

        doc.fontSize(16)
           .font('Helvetica')
           .fillColor('#2c3e50')
           .text(`en reconnaissance de votre généreux don de`, 60, 280, { align: 'center' });

        doc.fontSize(28)
           .font('Helvetica-Bold')
           .fillColor('#27ae60')
           .text(`${donation.amount.toFixed(2)} ${donation.currency}`, 60, 310, { align: 'center' });

        doc.fontSize(14)
           .font('Helvetica')
           .text(`effectué le ${new Date(donation.created_at).toLocaleDateString('fr-FR')}`, 60, 350, { align: 'center' });

        // Message de remerciement
        const thankYouMessage = `Votre contribution fait une différence réelle dans notre mission.
Nous vous remercions pour votre confiance et votre générosité.`;

        doc.fontSize(12)
           .text(thankYouMessage, 60, 400, {
             width: doc.page.width - 120,
             align: 'center',
             lineGap: 3
           });

        // Signature et date
        doc.fontSize(12)
           .text(`${this.organizationInfo.name}`, 60, 480, { align: 'center' })
           .text(`${new Date().toLocaleDateString('fr-FR')}`, 60, 500, { align: 'center' });

        doc.end();

      } catch (error) {
        reject(error);
      }
    });
  }

  // Utilitaires
  getPaymentMethodLabel(method) {
    const labels = {
      'card': 'Carte bancaire',
      'paypal': 'PayPal',
      'crypto': 'Cryptomonnaie',
      'bank': 'Virement SEPA',
      'stripe': 'Stripe'
    };
    return labels[method] || method;
  }

  generateVerificationHash(donation) {
    const crypto = require('crypto');
    const data = `${donation.id}-${donation.amount}-${donation.created_at}-${process.env.VERIFICATION_SECRET || 'default'}`;
    return crypto.createHash('sha256').update(data).digest('hex').substring(0, 16);
  }

  // Nettoyer les fichiers temporaires
  async cleanup() {
    try {
      const tempFiles = await fs.readdir(this.tempPath);
      const oldFiles = tempFiles.filter(file => {
        const filePath = path.join(this.tempPath, file);
        const stats = require('fs').statSync(filePath);
        const ageInHours = (Date.now() - stats.mtime.getTime()) / (1000 * 60 * 60);
        return ageInHours > 1; // Supprimer les fichiers de plus d'1 heure
      });

      for (const file of oldFiles) {
        await fs.unlink(path.join(this.tempPath, file));
      }

      if (oldFiles.length > 0) {
        console.log(`🧹 ${oldFiles.length} fichiers temporaires supprimés`);
      }
    } catch (error) {
      console.error('Erreur nettoyage fichiers temporaires:', error.message);
    }
  }

  // Compresser un PDF
  async compressPDF(pdfBuffer) {
    // Cette fonction nécessiterait une bibliothèque de compression PDF
    // Pour l'instant, on retourne le buffer original
    return pdfBuffer;
  }

  // Valider l'intégrité d'un PDF
  async validatePDF(pdfBuffer) {
    try {
      // Vérification basique de la signature PDF
      const pdfHeader = pdfBuffer.slice(0, 5).toString();
      return pdfHeader === '%PDF-';
    } catch (error) {
      return false;
    }
  }
}

module.exports = PDFService;