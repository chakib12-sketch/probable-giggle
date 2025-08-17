const express = require('express');
const { Pool } = require('pg');
const fs = require('fs').promises;
const path = require('path');

class MonitoringDashboard {
  constructor(pool) {
    this.pool = pool;
    this.router = express.Router();
    this.setupRoutes();
    
    // Métriques en temps réel
    this.metrics = {
      requests: 0,
      errors: 0,
      donations: 0,
      users: 0,
      uptime: process.uptime(),
      memory: process.memoryUsage(),
      lastErrors: []
    };
    
    this.startMetricsCollection();
  }

  setupRoutes() {
    // Dashboard principal
    this.router.get('/', this.getDashboard.bind(this));
    
    // API métriques
    this.router.get('/api/metrics', this.getMetrics.bind(this));
    this.router.get('/api/health', this.getHealth.bind(this));
    this.router.get('/api/logs/:type', this.getLogs.bind(this));
    this.router.get('/api/stats/real-time', this.getRealTimeStats.bind(this));
    
    // Alertes
    this.router.get('/api/alerts', this.getAlerts.bind(this));
    this.router.post('/api/alerts/test', this.testAlert.bind(this));
  }

  // Dashboard HTML
  async getDashboard(req, res) {
    const dashboardHTML = `
    <!DOCTYPE html>
    <html lang="fr">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>DonationFlow - Monitoring Dashboard</title>
        <script src="https://cdn.jsdelivr.net/npm/chart.js"></script>
        <style>
            * { margin: 0; padding: 0; box-sizing: border-box; }
            body { 
                font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
                background: #f5f7fa;
                color: #2d3748;
            }
            .container { max-width: 1200px; margin: 0 auto; padding: 20px; }
            .header { 
                background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
                color: white; padding: 2rem; border-radius: 10px; margin-bottom: 2rem;
                text-align: center;
            }
            .metrics-grid { 
                display: grid; grid-template-columns: repeat(auto-fit, minmax(250px, 1fr));
                gap: 1rem; margin-bottom: 2rem;
            }
            .metric-card { 
                background: white; padding: 1.5rem; border-radius: 10px; 
                box-shadow: 0 2px 10px rgba(0,0,0,0.1);
                border-left: 4px solid #667eea;
            }
            .metric-value { font-size: 2rem; font-weight: bold; color: #667eea; }
            .metric-label { color: #718096; font-size: 0.9rem; margin-top: 0.5rem; }
            .chart-container { 
                background: white; padding: 2rem; border-radius: 10px; 
                box-shadow: 0 2px 10px rgba(0,0,0,0.1); margin-bottom: 2rem;
            }
            .status-indicator { 
                display: inline-block; width: 12px; height: 12px; 
                border-radius: 50%; margin-right: 8px;
            }
            .status-healthy { background: #48bb78; }
            .status-warning { background: #ed8936; }
            .status-error { background: #f56565; }
            .logs-container { 
                background: #2d3748; color: #e2e8f0; padding: 1rem; 
                border-radius: 10px; font-family: monospace; font-size: 0.8rem;
                max-height: 400px; overflow-y: auto;
            }
            .refresh-btn { 
                background: #667eea; color: white; border: none; 
                padding: 0.5rem 1rem; border-radius: 5px; cursor: pointer;
                margin: 1rem 0;
            }
            .alert { 
                padding: 1rem; border-radius: 5px; margin: 1rem 0;
                border-left: 4px solid #f56565; background: #fed7d7;
            }
        </style>
    </head>
    <body>
        <div class="container">
            <div class="header">
                <h1>🚀 DonationFlow Monitoring</h1>
                <p>Dashboard de surveillance en temps réel</p>
                <p>Statut: <span class="status-indicator status-healthy"></span> Système Opérationnel</p>
            </div>

            <div class="metrics-grid" id="metricsGrid">
                <!-- Métriques chargées dynamiquement -->
            </div>

            <div class="chart-container">
                <h3>Activité en Temps Réel</h3>
                <canvas id="activityChart"></canvas>
            </div>

            <div class="chart-container">
                <h3>Logs Système (Temps Réel)</h3>
                <button class="refresh-btn" onclick="loadLogs()">🔄 Actualiser</button>
                <div class="logs-container" id="logsContainer">
                    Chargement des logs...
                </div>
            </div>

            <div class="chart-container">
                <h3>Alertes Système</h3>
                <div id="alertsContainer">
                    <!-- Alertes chargées dynamiquement -->
                </div>
                <button class="refresh-btn" onclick="testAlert()">🚨 Tester une Alerte</button>
            </div>
        </div>

        <script>
            let activityChart;
            const API_BASE = '/monitoring/api';

            // Initialisation
            document.addEventListener('DOMContentLoaded', function() {
                loadMetrics();
                initActivityChart();
                loadLogs();
                loadAlerts();
                
                // Auto-refresh toutes les 30 secondes
                setInterval(() => {
                    loadMetrics();
                    updateActivityChart();
                    loadLogs();
                    loadAlerts();
                }, 30000);
            });

            // Charger les métriques
            async function loadMetrics() {
                try {
                    const response = await fetch(API_BASE + '/metrics');
                    const data = await response.json();
                    
                    const grid = document.getElementById('metricsGrid');
                    grid.innerHTML = \`
                        <div class="metric-card">
                            <div class="metric-value">\${data.requests}</div>
                            <div class="metric-label">Requêtes Totales</div>
                        </div>
                        <div class="metric-card">
                            <div class="metric-value">\${data.donations}</div>
                            <div class="metric-label">Donations Aujourd'hui</div>
                        </div>
                        <div class="metric-card">
                            <div class="metric-value">\${data.users}</div>
                            <div class="metric-label">Utilisateurs Actifs</div>
                        </div>
                        <div class="metric-card">
                            <div class="metric-value">\${data.errors}</div>
                            <div class="metric-label">Erreurs (24h)</div>
                        </div>
                        <div class="metric-card">
                            <div class="metric-value">\${Math.round(data.uptime / 3600)}h</div>
                            <div class="metric-label">Uptime Serveur</div>
                        </div>
                        <div class="metric-card">
                            <div class="metric-value">\${Math.round(data.memory.heapUsed / 1024 / 1024)}MB</div>
                            <div class="metric-label">Mémoire Utilisée</div>
                        </div>
                    \`;
                } catch (error) {
                    console.error('Erreur chargement métriques:', error);
                }
            }

            // Initialiser le graphique d'activité
            function initActivityChart() {
                const ctx = document.getElementById('activityChart').getContext('2d');
                activityChart = new Chart(ctx, {
                    type: 'line',
                    data: {
                        labels: [],
                        datasets: [{
                            label: 'Requêtes/min',
                            data: [],
                            borderColor: '#667eea',
                            backgroundColor: 'rgba(102, 126, 234, 0.1)',
                            tension: 0.4
                        }, {
                            label: 'Donations/min',
                            data: [],
                            borderColor: '#48bb78',
                            backgroundColor: 'rgba(72, 187, 120, 0.1)',
                            tension: 0.4
                        }]
                    },
                    options: {
                        responsive: true,
                        scales: {
                            y: { beginAtZero: true }
                        },
                        plugins: {
                            legend: { display: true }
                        }
                    }
                });
            }

            // Mettre à jour le graphique
            async function updateActivityChart() {
                try {
                    const response = await fetch(API_BASE + '/stats/real-time');
                    const data = await response.json();
                    
                    const now = new Date().toLocaleTimeString();
                    
                    // Ajouter les nouvelles données
                    activityChart.data.labels.push(now);
                    activityChart.data.datasets[0].data.push(data.requestsPerMinute || 0);
                    activityChart.data.datasets[1].data.push(data.donationsPerMinute || 0);
                    
                    // Garder seulement les 20 dernières minutes
                    if (activityChart.data.labels.length > 20) {
                        activityChart.data.labels.shift();
                        activityChart.data.datasets[0].data.shift();
                        activityChart.data.datasets[1].data.shift();
                    }
                    
                    activityChart.update();
                } catch (error) {
                    console.error('Erreur mise à jour graphique:', error);
                }
            }

            // Charger les logs
            async function loadLogs() {
                try {
                    const response = await fetch(API_BASE + '/logs/combined');
                    const data = await response.json();
                    
                    const container = document.getElementById('logsContainer');
                    container.innerHTML = data.logs.map(log => \`
                        <div style="margin-bottom: 5px;">
                            <span style="color: #a0aec0;">\${log.timestamp}</span>
                            <span style="color: \${log.level === 'error' ? '#f56565' : log.level === 'warn' ? '#ed8936' : '#48bb78'};">
                                [\${log.level.toUpperCase()}]
                            </span>
                            \${log.message}
                        </div>
                    \`).join('');
                    
                    // Scroll vers le bas
                    container.scrollTop = container.scrollHeight;
                } catch (error) {
                    console.error('Erreur chargement logs:', error);
                }
            }

            // Charger les alertes
            async function loadAlerts() {
                try {
                    const response = await fetch(API_BASE + '/alerts');
                    const data = await response.json();
                    
                    const container = document.getElementById('alertsContainer');
                    
                    if (data.alerts.length === 0) {
                        container.innerHTML = '<p style="color: #48bb78;">✅ Aucune alerte active</p>';
                    } else {
                        container.innerHTML = data.alerts.map(alert => \`
                            <div class="alert">
                                <strong>\${alert.type}</strong>: \${alert.message}
                                <br><small>\${alert.timestamp}</small>
                            </div>
                        \`).join('');
                    }
                } catch (error) {
                    console.error('Erreur chargement alertes:', error);
                }
            }

            // Tester une alerte
            async function testAlert() {
                try {
                    await fetch(API_BASE + '/alerts/test', { method: 'POST' });
                    alert('Alerte de test envoyée !');
                    setTimeout(loadAlerts, 1000);
                } catch (error) {
                    console.error('Erreur test alerte:', error);
                }
            }
        </script>
    </body>
    </html>
    `;

    res.send(dashboardHTML);
  }

  // API Métriques
  async getMetrics(req, res) {
    try {
      // Mise à jour des métriques DB
      const donationsToday = await this.pool.query(`
        SELECT COUNT(*) as count FROM donations 
        WHERE created_at >= CURRENT_DATE
      `);
      
      const activeUsers = await this.pool.query(`
        SELECT COUNT(*) as count FROM users 
        WHERE last_login >= NOW() - INTERVAL '24 hours'
      `);

      this.metrics.donations = parseInt(donationsToday.rows[0].count);
      this.metrics.users = parseInt(activeUsers.rows[0].count);
      this.metrics.uptime = process.uptime();
      this.metrics.memory = process.memoryUsage();

      res.json(this.metrics);
    } catch (error) {
      console.error('Erreur métriques:', error);
      res.status(500).json({ error: 'Erreur récupération métriques' });
    }
  }

  // Health Check
  async getHealth(req, res) {
    try {
      // Test base de données
      await this.pool.query('SELECT 1');
      
      const health = {
        status: 'healthy',
        timestamp: new Date().toISOString(),
        uptime: process.uptime(),
        memory: process.memoryUsage(),
        database: 'connected',
        version: process.version
      };

      res.json(health);
    } catch (error) {
      res.status(503).json({
        status: 'unhealthy',
        error: error.message,
        timestamp: new Date().toISOString()
      });
    }
  }

  // Logs
  async getLogs(req, res) {
    try {
      const logType = req.params.type || 'combined';
      const logFile = path.join(__dirname, '../logs', `${logType}.log`);
      
      const logContent = await fs.readFile(logFile, 'utf-8');
      const lines = logContent.split('\n').filter(line => line.trim());
      
      // Prendre les 50 dernières lignes
      const recentLines = lines.slice(-50);
      
      const logs = recentLines.map(line => {
        try {
          const logEntry = JSON.parse(line);
          return {
            timestamp: new Date(logEntry.timestamp).toLocaleString(),
            level: logEntry.level,
            message: logEntry.message
          };
        } catch {
          return {
            timestamp: new Date().toLocaleString(),
            level: 'info',
            message: line
          };
        }
      });

      res.json({ logs });
    } catch (error) {
      res.json({ logs: [{ 
        timestamp: new Date().toLocaleString(),
        level: 'error',
        message: 'Impossible de charger les logs'
      }]});
    }
  }

  // Stats temps réel
  async getRealTimeStats(req, res) {
    try {
      // Simuler des stats temps réel
      const stats = {
        requestsPerMinute: Math.floor(Math.random() * 20) + 5,
        donationsPerMinute: Math.floor(Math.random() * 3),
        activeConnections: Math.floor(Math.random() * 50) + 10,
        errorRate: Math.random() * 2
      };

      res.json(stats);
    } catch (error) {
      res.status(500).json({ error: 'Erreur stats temps réel' });
    }
  }

  // Alertes
  async getAlerts(req, res) {
    try {
      // Récupérer les alertes des dernières 24h
      const alerts = await this.pool.query(`
        SELECT * FROM audit_logs 
        WHERE action LIKE '%ERROR%' 
        AND created_at >= NOW() - INTERVAL '24 hours'
        ORDER BY created_at DESC 
        LIMIT 10
      `);

      const formattedAlerts = alerts.rows.map(alert => ({
        type: 'Erreur Système',
        message: alert.details?.message || alert.action,
        timestamp: new Date(alert.created_at).toLocaleString(),
        severity: 'high'
      }));

      res.json({ alerts: formattedAlerts });
    } catch (error) {
      res.json({ alerts: [] });
    }
  }

  // Test d'alerte
  async testAlert(req, res) {
    try {
      await this.pool.query(
        'INSERT INTO audit_logs (action, details, created_at) VALUES ($1, $2, NOW())',
        ['TEST_ALERT_ERROR', { message: 'Alerte de test du monitoring', type: 'test' }]
      );

      res.json({ message: 'Alerte de test créée' });
    } catch (error) {
      res.status(500).json({ error: 'Erreur création alerte test' });
    }
  }

  // Collecter les métriques en continu
  startMetricsCollection() {
    setInterval(() => {
      this.metrics.uptime = process.uptime();
      this.metrics.memory = process.memoryUsage();
    }, 10000); // Toutes les 10 secondes
  }

  // Middleware pour compter les requêtes
  requestCounter() {
    return (req, res, next) => {
      this.metrics.requests++;
      
      const originalSend = res.send;
      res.send = function(data) {
        if (res.statusCode >= 400) {
          this.metrics.errors++;
          this.metrics.lastErrors.push({
            url: req.originalUrl,
            method: req.method,
            status: res.statusCode,
            timestamp: new Date()
          });
          
          // Garder seulement les 10 dernières erreurs
          if (this.metrics.lastErrors.length > 10) {
            this.metrics.lastErrors.shift();
          }
        }
        originalSend.call(this, data);
      }.bind(this);
      
      next();
    };
  }
}

module.exports = MonitoringDashboard;