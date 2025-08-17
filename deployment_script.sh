#!/bin/bash

# ================================
# 🚀 SCRIPT DE DÉPLOIEMENT AUTOMATISÉ
# DonationFlow - Version Robuste
# ================================

set -e # Arrêter sur la première erreur

# Couleurs pour les messages
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# Configuration
PROJECT_NAME="donationflow"
NODE_VERSION="18"
BACKUP_DIR="/opt/backups/$PROJECT_NAME"
DEPLOY_DIR="/opt/$PROJECT_NAME"
SERVICE_NAME="donationflow"

# Fonctions utilitaires
log_info() {
    echo -e "${BLUE}[INFO]${NC} $1"
}

log_success() {
    echo -e "${GREEN}[SUCCESS]${NC} $1"
}

log_warning() {
    echo -e "${YELLOW}[WARNING]${NC} $1"
}

log_error() {
    echo -e "${RED}[ERROR]${NC} $1"
}

# Vérifier si on est root
check_root() {
    if [[ $EUID -ne 0 ]]; then
        log_error "Ce script doit être exécuté en tant que root"
        exit 1
    fi
}

# Vérifier les dépendances système
check_dependencies() {
    log_info "Vérification des dépendances..."
    
    local deps=("git" "curl" "postgresql" "nginx")
    local missing_deps=()
    
    for dep in "${deps[@]}"; do
        if ! command -v $dep &> /dev/null; then
            missing_deps+=("$dep")
        fi
    done
    
    if [ ${#missing_deps[@]} -ne 0 ]; then
        log_error "Dépendances manquantes: ${missing_deps[*]}"
        log_info "Installation des dépendances manquantes..."
        apt-get update
        apt-get install -y "${missing_deps[@]}"
    fi
    
    log_success "Toutes les dépendances sont présentes"
}

# Installer Node.js
install_nodejs() {
    log_info "Vérification de Node.js..."
    
    if ! command -v node &> /dev/null || ! node -v | grep -q "v$NODE_VERSION"; then
        log_info "Installation de Node.js $NODE_VERSION..."
        curl -fsSL https://deb.nodesource.com/setup_${NODE_VERSION}.x | bash -
        apt-get install -y nodejs
    fi
    
    # Installer PM2 globalement
    if ! command -v pm2 &> /dev/null; then
        log_info "Installation de PM2..."
        npm install -g pm2
    fi
    
    log_success "Node.js $(node -v) et PM2 installés"
}

# Configurer PostgreSQL
setup_postgresql() {
    log_info "Configuration de PostgreSQL..."
    
    # Vérifier si la base existe déjà
    if sudo -u postgres psql -lqt | cut -d \| -f 1 | grep -qw $PROJECT_NAME; then
        log_warning "La base de données $PROJECT_NAME existe déjà"
    else
        log_info "Création de la base de données..."
        sudo -u postgres createdb $PROJECT_NAME
        sudo -u postgres psql -c "CREATE USER ${PROJECT_NAME}_user WITH ENCRYPTED PASSWORD 'changeme_production';"
        sudo -u postgres psql -c "GRANT ALL PRIVILEGES ON DATABASE $PROJECT_NAME TO ${PROJECT_NAME}_user;"
    fi
    
    log_success "PostgreSQL configuré"
}

# Créer un backup de la version actuelle
create_backup() {
    if [ -d "$DEPLOY_DIR" ]; then
        log_info "Création d'un backup..."
        
        mkdir -p "$BACKUP_DIR"
        local backup_name="backup_$(date +%Y%m%d_%H%M%S)"
        
        # Backup des fichiers
        tar -czf "$BACKUP_DIR/${backup_name}_files.tar.gz" -C "$(dirname $DEPLOY_DIR)" "$(basename $DEPLOY_DIR)" 2>/dev/null || true
        
        # Backup de la base de données
        sudo -u postgres pg_dump $PROJECT_NAME > "$BACKUP_DIR/${backup_name}_db.sql"
        
        # Garder seulement les 5 derniers backups
        ls -t "$BACKUP_DIR"/*.tar.gz | tail -n +6 | xargs rm -f 2>/dev/null || true
        ls -t "$BACKUP_DIR"/*.sql | tail -n +6 | xargs rm -f 2>/dev/null || true
        
        log_success "Backup créé: $backup_name"
    fi
}

# Déployer l'application
deploy_application() {
    log_info "Déploiement de l'application..."
    
    # Arrêter l'application si elle tourne
    if pm2 describe $SERVICE_NAME > /dev/null 2>&1; then
        log_info "Arrêt de l'application existante..."
        pm2 stop $SERVICE_NAME
    fi
    
    # Créer le répertoire de déploiement
    mkdir -p "$DEPLOY_DIR"
    cd "$DEPLOY_DIR"
    
    # Cloner ou mettre à jour le code
    if [ -d ".git" ]; then
        log_info "Mise à jour du code depuis Git..."
        git fetch --all
        git reset --hard origin/main
    else
        log_info "Clone du repository..."
        if [ ! -z "$GIT_REPO" ]; then
            git clone "$GIT_REPO" .
        else
            log_error "Variable GIT_REPO non définie"
            exit 1
        fi
    fi
    
    # Installation des dépendances
    log_info "Installation des dépendances npm..."
    npm ci --production --silent
    
    log_success "Application déployée"
}

# Configurer les variables d'environnement
setup_environment() {
    log_info "Configuration de l'environnement..."
    
    local env_file="$DEPLOY_DIR/.env"
    
    # Créer le fichier .env s'il n'existe pas
    if [ ! -f "$env_file" ]; then
        log_info "Création du fichier .env..."
        cat > "$env_file" << EOF
# Configuration Production
NODE_ENV=production
PORT=3000
FRONTEND_URL=https://votredomaine.com

# JWT Secret (généré automatiquement)
JWT_SECRET=$(openssl rand -hex 32)

# Base de données PostgreSQL
DB_HOST=localhost
DB_PORT=5432
DB_NAME=$PROJECT_NAME
DB_USER=${PROJECT_NAME}_user
DB_PASSWORD=changeme_production

# Stripe (À configurer)
STRIPE_PUBLIC_KEY=pk_live_votre_cle
STRIPE_SECRET_KEY=sk_live_votre_cle

# SendGrid (À configurer)
SENDGRID_API_KEY=SG.votre_cle
FROM_EMAIL=noreply@votredomaine.com

# Autres services (À configurer)
ETHEREUM_RPC_URL=https://mainnet.infura.io/v3/votre_cle
TWILIO_ACCOUNT_SID=votre_sid
TWILIO_AUTH_TOKEN=votre_token

# Sécurité
VERIFICATION_SECRET=$(openssl rand -hex 32)
EOF
        
        log_warning "Fichier .env créé avec des valeurs par défaut"
        log_warning "IMPORTANT: Configurez vos clés API avant le lancement"
    fi
    
    # Sécuriser les permissions
    chown root:root "$env_file"
    chmod 600 "$env_file"
    
    log_success "Environnement configuré"
}

# Exécuter les migrations de base de données
run_migrations() {
    log_info "Exécution des migrations de base de données..."
    
    cd "$DEPLOY_DIR"
    npm run migrate || {
        log_error "Échec des migrations"
        return 1
    }
    
    log_success "Migrations exécutées"
}

# Configurer Nginx comme reverse proxy
setup_nginx() {
    log_info "Configuration de Nginx..."
    
    local nginx_config="/etc/nginx/sites-available/$PROJECT_NAME"
    local domain="${DOMAIN:-localhost}"
    
    cat > "$nginx_config" << EOF
server {
    listen 80;
    server_name $domain;
    
    # Redirection vers HTTPS (si certificat SSL configuré)
    # return 301 https://\$server_name\$request_uri;

    # Configuration HTTP temporaire
    location / {
        proxy_pass http://localhost:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_cache_bypass \$http_upgrade;
        
        # Timeouts
        proxy_connect_timeout       60s;
        proxy_send_timeout          60s;
        proxy_read_timeout          60s;
    }
    
    # Fichiers statiques (si applicable)
    location /static/ {
        root $DEPLOY_DIR/public;
        expires 1y;
        add_header Cache-Control "public, immutable";
    }
    
    # Logs
    access_log /var/log/nginx/${PROJECT_NAME}_access.log;
    error_log /var/log/nginx/${PROJECT_NAME}_error.log;
}
EOF

    # Activer le site
    ln -sf "$nginx_config" "/etc/nginx/sites-enabled/$PROJECT_NAME"
    
    # Tester la configuration
    if nginx -t; then
        systemctl reload nginx
        log_success "Nginx configuré et rechargé"
    else
        log_error "Erreur dans la configuration Nginx"
        return 1
    fi
}

# Configurer SSL avec Let's Encrypt (optionnel)
setup_ssl() {
    if [ ! -z "$DOMAIN" ] && [ "$DOMAIN" != "localhost" ]; then
        log_info "Configuration SSL avec Let's Encrypt..."
        
        if command -v certbot &> /dev/null; then
            certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos -m "admin@$DOMAIN"
            log_success "Certificat SSL configuré"
        else
            log_warning "Certbot non installé, SSL ignoré"
        fi
    fi
}

# Démarrer l'application avec PM2
start_application() {
    log_info "Démarrage de l'application..."
    
    cd "$DEPLOY_DIR"
    
    # Configuration PM2
    cat > "ecosystem.config.js" << EOF
module.exports = {
  apps: [{
    name: '$SERVICE_NAME',
    script: './server.js',
    instances: 'max',
    exec_mode: 'cluster',
    env: {
      NODE_ENV: 'production',
      PORT: 3000
    },
    error_file: './logs/pm2-error.log',
    out_file: './logs/pm2-out.log',
    log_file: './logs/pm2-combined.log',
    max_memory_restart: '1G',
    watch: false,
    ignore_watch: ['node_modules', 'logs'],
    restart_delay: 4000
  }]
};
EOF
    
    # Créer le répertoire de logs
    mkdir -p logs
    
    # Démarrer avec PM2
    pm2 start ecosystem.config.js
    pm2 save
    pm2 startup
    
    log_success "Application démarrée avec PM2"
}

# Vérifier que l'application fonctionne
health_check() {
    log_info "Vérification de l'état de l'application..."
    
    local max_attempts=30
    local attempt=0
    
    while [ $attempt -lt $max_attempts ]; do
        if curl -f -s http://localhost:3000/api/health > /dev/null; then
            log_success "Application en ligne et opérationnelle"
            return 0
        fi
        
        attempt=$((attempt + 1))
        log_info "Tentative $attempt/$max_attempts..."
        sleep 2
    done
    
    log_error "L'application ne répond pas après $max_attempts tentatives"
    return 1
}

# Configurer le monitoring et les alertes
setup_monitoring() {
    log_info "Configuration du monitoring..."
    
    # Script de monitoring simple
    cat > "/usr/local/bin/${PROJECT_NAME}-monitor" << 'EOF'
#!/bin/bash

SERVICE_NAME="donationflow"
LOG_FILE="/var/log/donationflow-monitor.log"

# Vérifier si l'application répond
if ! curl -f -s http://localhost:3000/api/health > /dev/null; then
    echo "$(date): Application ne répond pas - Redémarrage" >> $LOG_FILE
    pm2 restart $SERVICE_NAME
    
    # Envoyer une alerte (optionnel)
    # curl -X POST "https://api.telegram.org/bot<TOKEN>/sendMessage" \
    #      -d "chat_id=<CHAT_ID>&text=⚠️ $SERVICE_NAME redémarré automatiquement"
fi

# Vérifier l'utilisation mémoire
MEMORY_USAGE=$(ps aux | grep "node.*server.js" | grep -v grep | awk '{sum += $6} END {print sum/1024}')
if (( $(echo "$MEMORY_USAGE > 1000" | bc -l) )); then
    echo "$(date): Utilisation mémoire élevée: ${MEMORY_USAGE}MB" >> $LOG_FILE
fi
EOF
    
    chmod +x "/usr/local/bin/${PROJECT_NAME}-monitor"
    
    # Crontab pour le monitoring (toutes les 5 minutes)
    (crontab -l 2>/dev/null; echo "*/5 * * * * /usr/local/bin/${PROJECT_NAME}-monitor") | crontab -
    
    log_success "Monitoring configuré"
}

# Nettoyage et optimisation
cleanup_and_optimize() {
    log_info "Nettoyage et optimisation..."
    
    cd "$DEPLOY_DIR"
    
    # Nettoyer les modules non utilisés
    npm prune --production
    
    # Nettoyer les caches
    npm cache clean --force
    
    # Optimiser les logs (rotation)
    cat > "/etc/logrotate.d/$PROJECT_NAME" << EOF
$DEPLOY_DIR/logs/*.log {
    daily
    missingok
    rotate 7
    compress
    delaycompress
    notifempty
    copytruncate
}

/var/log/${PROJECT_NAME}*.log {
    daily
    missingok
    rotate 14
    compress
    delaycompress
    notifempty
}
EOF
    
    log_success "Nettoyage et optimisation terminés"
}

# Fonction principale de déploiement
main() {
    log_info "🚀 Début du déploiement de DonationFlow"
    log_info "=================================="
    
    # Vérifications préliminaires
    check_root
    check_dependencies
    
    # Préparation
    install_nodejs
    setup_postgresql
    
    # Sauvegarde
    create_backup
    
    # Déploiement
    deploy_application
    setup_environment
    run_migrations
    
    # Configuration serveur web
    setup_nginx
    setup_ssl
    
    # Démarrage
    start_application
    
    # Vérifications finales
    health_check
    
    # Configuration avancée
    setup_monitoring
    cleanup_and_optimize
    
    # Résumé
    log_success "=================================="
    log_success "🎉 Déploiement terminé avec succès!"
    log_success "=================================="
    log_info "Application: http://$(hostname -I | awk '{print $1}'):3000"
    log_info "Monitoring: pm2 monit"
    log_info "Logs: pm2 logs $SERVICE_NAME"
    log_info "Status: pm2 status"
    
    log_warning "⚠️  ACTIONS REQUISES:"
    log_warning "1. Configurez vos clés API dans $DEPLOY_DIR/.env"
    log_warning "2. Configurez votre domaine si nécessaire"
    log_warning "3. Testez tous les flux de paiement"
    log_warning "4. Configurez les alertes de monitoring"
    
    log_info "🔧 Commandes utiles:"
    log_info "- Redémarrer: pm2 restart $SERVICE_NAME"
    log_info "- Voir les logs: pm2 logs $SERVICE_NAME"
    log_info "- Status: pm2 status"
    log_info "- Monitoring: pm2 monit"
}

# Gestion des arguments de ligne de commande
case "${1:-deploy}" in
    "deploy")
        main
        ;;
    "backup")
        create_backup
        ;;
    "restart")
        pm2 restart $SERVICE_NAME
        log_success "Application redémarrée"
        ;;
    "status")
        pm2 status
        ;;
    "logs")
        pm2 logs $SERVICE_NAME
        ;;
    "help")
        echo "Usage: $0 [deploy|backup|restart|status|logs|help]"
        echo ""
        echo "Commands:"
        echo "  deploy   - Déploiement complet (défaut)"
        