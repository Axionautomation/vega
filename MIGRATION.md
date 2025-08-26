# Vega by Axion - AWS Migration Guide

This guide covers deploying Vega by Axion to AWS with a custom subdomain and database setup.

---

## 🚀 AWS Deployment Options

### Option 1: Docker Compose on EC2 (Simplest)

#### EC2 Instance Setup
```bash
# 1. Launch EC2 instance (t3.large or larger recommended)
# - Ubuntu 22.04 LTS
# - Security groups: 22 (SSH), 80 (HTTP), 443 (HTTPS), 3008, 8585, 5432 (PostgreSQL), 6379 (Redis), 18123 (ClickHouse), 9000 (MinIO)

# 2. Install dependencies
sudo apt update && sudo apt install -y docker.io docker-compose-plugin git nodejs npm
sudo usermod -aG docker ubuntu
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.39.0/install.sh | bash
# Logout/login, then: nvm install 18 && npm install -g yarn

# 3. Clone and deploy
git clone <your-repo>
cd helicone/docker
cp .env.example .env
# Edit .env with your domain and production settings
docker compose up -d db redis clickhouse minio mailhog

# 4. Start services (in separate terminals/tmux)
cd ../valhalla/jawn && yarn install && yarn dev
cd ../web && yarn install && yarn dev:better-auth
```

### Option 2: ECS with Application Load Balancer (Production)
```bash
# Use AWS ECS with Fargate
# ALB routes: 
# - yourdomain.com -> Web service (port 3008)
# - yourdomain.com/api -> Jawn service (port 8585)
# - Use RDS for PostgreSQL, ElastiCache for Redis, S3 for storage
```

---

## 🗄️ Database Setup

### Option 1: Self-Hosted Databases (EC2)
Uses the existing Docker setup with persistent volumes and backups.

```bash
# Already included in docker-compose.yml
# Services: PostgreSQL, Redis, ClickHouse, MinIO

# Create backup scripts
mkdir -p ~/backups

# PostgreSQL backup script
cat > ~/backups/backup-postgres.sh << 'EOF'
#!/bin/bash
DATE=$(date +%Y%m%d_%H%M%S)
docker exec helicone-postgres-flyway-test pg_dump -U postgres helicone_test > ~/backups/postgres_$DATE.sql
# Keep last 7 days
find ~/backups -name "postgres_*.sql" -mtime +7 -delete
EOF

# ClickHouse backup script
cat > ~/backups/backup-clickhouse.sh << 'EOF'
#!/bin/bash
DATE=$(date +%Y%m%d_%H%M%S)
docker exec helicone-clickhouse clickhouse-client --query "BACKUP DATABASE default TO File('/var/lib/clickhouse/backups/backup_$DATE')"
EOF

chmod +x ~/backups/*.sh

# Set up cron jobs for backups
crontab -e
# Add: 0 2 * * * ~/backups/backup-postgres.sh
# Add: 0 3 * * * ~/backups/backup-clickhouse.sh
```

### Option 2: AWS Managed Databases (Recommended for Production)

#### RDS PostgreSQL Setup
```bash
# 1. Create RDS PostgreSQL instance
aws rds create-db-instance \
    --db-instance-identifier vega-postgres \
    --db-instance-class db.t3.micro \
    --engine postgres \
    --engine-version 15.4 \
    --allocated-storage 20 \
    --db-name helicone_test \
    --master-username postgres \
    --master-user-password YOUR_SECURE_PASSWORD \
    --vpc-security-group-ids sg-xxxxxxxxx \
    --backup-retention-period 7 \
    --storage-encrypted

# 2. Update environment variables
DATABASE_URL=postgresql://postgres:password@vega-postgres.xxxxxxxxx.us-east-1.rds.amazonaws.com:5432/helicone_test
```

#### ElastiCache Redis Setup
```bash
# Create ElastiCache Redis cluster
aws elasticache create-cache-cluster \
    --cache-cluster-id vega-redis \
    --engine redis \
    --cache-node-type cache.t3.micro \
    --num-cache-nodes 1 \
    --security-group-ids sg-xxxxxxxxx

# Redis connection string
REDIS_URL=redis://vega-redis.xxxxxx.cache.amazonaws.com:6379
```

#### ClickHouse Setup Options

**Option A: Self-hosted ClickHouse on EC2**
```bash
# Use existing Docker setup or install directly
sudo apt install -y clickhouse-server clickhouse-client
sudo systemctl enable clickhouse-server
sudo systemctl start clickhouse-server
```

**Option B: ClickHouse Cloud**
```bash
# Sign up at https://clickhouse.cloud
# Get connection details
CLICKHOUSE_HOST=https://your-cluster.clickhouse.cloud:8443
CLICKHOUSE_USER=your-username
CLICKHOUSE_PASSWORD=your-password
```

#### S3 Storage Setup
```bash
# Create S3 bucket for file storage
aws s3 mb s3://vega-storage-bucket

# Create IAM user with S3 access
aws iam create-user --user-name vega-s3-user
aws iam attach-user-policy --user-name vega-s3-user --policy-arn arn:aws:iam::aws:policy/AmazonS3FullAccess
aws iam create-access-key --user-name vega-s3-user

# Environment variables
S3_ENDPOINT=https://s3.amazonaws.com
S3_BUCKET_NAME=vega-storage-bucket
S3_ACCESS_KEY=YOUR_ACCESS_KEY
S3_SECRET_KEY=YOUR_SECRET_KEY
S3_REGION=us-east-1
```

### Database Migration Scripts

#### PostgreSQL Migration
```sql
-- Run this after setting up RDS PostgreSQL
-- Connect: psql -h your-rds-endpoint -U postgres -d helicone_test

-- Better Auth Tables (required)
CREATE TABLE IF NOT EXISTS "user" (
    id TEXT NOT NULL PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    emailVerified BOOLEAN NOT NULL DEFAULT false,
    name TEXT,
    image TEXT,
    createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS session (
    id TEXT NOT NULL PRIMARY KEY,
    expiresAt TIMESTAMP NOT NULL,
    token TEXT NOT NULL UNIQUE,
    createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ipAddress TEXT,
    userAgent TEXT,
    userId TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS account (
    id TEXT NOT NULL PRIMARY KEY,
    accountId TEXT NOT NULL,
    providerId TEXT NOT NULL,
    userId TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
    accessToken TEXT,
    refreshToken TEXT,
    idToken TEXT,
    accessTokenExpiresAt TIMESTAMP,
    refreshTokenExpiresAt TIMESTAMP,
    scope TEXT,
    password TEXT,
    createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS verification (
    id TEXT NOT NULL PRIMARY KEY,
    identifier TEXT NOT NULL,
    value TEXT NOT NULL,
    expiresAt TIMESTAMP NOT NULL,
    createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Run existing Supabase migrations
-- Copy files from /supabase/migrations/ and run them in order
```

---

## 🌐 Subdomain Setup

### DNS Configuration
```bash
# In your domain registrar or Route 53:
# A record: vega.yourdomain.com -> EC2_IP_ADDRESS
# CNAME: api.vega.yourdomain.com -> vega.yourdomain.com (optional)

# If using Route 53:
aws route53 change-resource-record-sets --hosted-zone-id Z123456789 --change-batch '{
  "Changes": [{
    "Action": "CREATE",
    "ResourceRecordSet": {
      "Name": "vega.yourdomain.com",
      "Type": "A",
      "TTL": 300,
      "ResourceRecords": [{"Value": "YOUR_EC2_IP"}]
    }
  }]
}'
```

### SSL with Let's Encrypt + Nginx
```bash
# Install Nginx and Certbot
sudo apt install -y nginx certbot python3-certbot-nginx

# Create Nginx configuration
sudo tee /etc/nginx/sites-available/vega << 'EOF'
server {
    listen 80;
    server_name vega.yourdomain.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name vega.yourdomain.com;
    
    ssl_certificate /etc/letsencrypt/live/vega.yourdomain.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/vega.yourdomain.com/privkey.pem;
    
    # SSL Security Headers
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_ciphers ECDHE-RSA-AES128-GCM-SHA256:ECDHE-RSA-AES256-GCM-SHA384;
    ssl_prefer_server_ciphers off;
    
    # Security Headers
    add_header X-Frame-Options DENY;
    add_header X-Content-Type-Options nosniff;
    add_header X-XSS-Protection "1; mode=block";
    
    # Frontend (Next.js)
    location / {
        proxy_pass http://localhost:3008;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        
        # WebSocket support
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
    }
    
    # Backend API (Jawn)
    location /api/ {
        proxy_pass http://localhost:8585/;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
EOF

# Enable site and get SSL certificate
sudo ln -s /etc/nginx/sites-available/vega /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl reload nginx
sudo certbot --nginx -d vega.yourdomain.com

# Auto-renewal
sudo systemctl enable certbot.timer
```

---

## 💻 Claude Code on AWS Server

### Option 1: Install Claude Code on EC2
```bash
# Check if Claude Code has a direct Linux installer
# This may not be available yet, but check documentation

# If available:
curl -fsSL https://claude.ai/install.sh | sh

# Or download and install manually if provided
wget https://releases.claude.ai/claude-code-linux.tar.gz
tar -xzf claude-code-linux.tar.gz
sudo mv claude-code /usr/local/bin/
```

### Option 2: VS Code Server with Claude Extension
```bash
# Install code-server for web-based VS Code
curl -fsSL https://code-server.dev/install.sh | sh

# Configure code-server
mkdir -p ~/.config/code-server
cat > ~/.config/code-server/config.yaml << 'EOF'
bind-addr: 127.0.0.1:8080
auth: password
password: your-secure-password
cert: false
EOF

# Start code-server
sudo systemctl enable --now code-server@$USER

# Add Nginx location for code-server
sudo tee -a /etc/nginx/sites-available/vega << 'EOF'

    # Code Server
    location /code/ {
        proxy_pass http://localhost:8080/;
        proxy_set_header Host $host;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection upgrade;
        proxy_set_header Accept-Encoding gzip;
    }
EOF

sudo systemctl reload nginx
# Access via https://vega.yourdomain.com/code/
```

### Option 3: SSH with Local Claude Code
```bash
# Keep Claude Code on local machine
# Use SSH for server access
ssh -i your-key.pem ubuntu@vega.yourdomain.com

# Or use SSH tunneling for development
ssh -L 3008:localhost:3008 -L 8585:localhost:8585 ubuntu@your-server-ip
```

---

## 🔧 Environment Configuration

### Production Environment Files

#### web/.env.production
```bash
# Domain Configuration
NEXT_PUBLIC_HELICONE_JAWN_SERVICE=https://vega.yourdomain.com/api
NEXTAUTH_URL=https://vega.yourdomain.com

# Database
DATABASE_URL=postgresql://postgres:password@your-rds-endpoint:5432/helicone_test

# Authentication
BETTER_AUTH_SECRET=your-very-secure-secret-key-here
NEXT_PUBLIC_BETTER_AUTH=true

# ClickHouse
CLICKHOUSE_HOST=https://your-clickhouse-endpoint:8443
CLICKHOUSE_USER=your-username
CLICKHOUSE_PASSWORD=your-password

# S3 Storage
S3_ENDPOINT=https://s3.amazonaws.com
S3_BUCKET_NAME=vega-storage-bucket
S3_ACCESS_KEY=your-access-key
S3_SECRET_KEY=your-secret-key
S3_REGION=us-east-1

# Email (using SES or other SMTP)
SMTP_HOST=email-smtp.us-east-1.amazonaws.com
SMTP_PORT=587
SMTP_USER=your-ses-username
SMTP_PASSWORD=your-ses-password
SMTP_SECURE=true

# Environment
NODE_ENV=production
VERCEL_ENV=production
```

#### valhalla/jawn/.env.production
```bash
# Server
PORT=8585

# Database
SUPABASE_DATABASE_URL=postgresql://postgres:password@your-rds-endpoint:5432/helicone_test

# ClickHouse
CLICKHOUSE_CREDS='{
  "CLICKHOUSE_HOST": "https://your-clickhouse-endpoint:8443",
  "CLICKHOUSE_USER": "your-username",
  "CLICKHOUSE_PASSWORD": "your-password",
  "CLICKHOUSE_HQL_USER": "hql_user",
  "CLICKHOUSE_HQL_PASSWORD": "hql_password"
}'

# S3 Storage
S3_ENDPOINT=https://s3.amazonaws.com
S3_ACCESS_KEY=your-access-key
S3_SECRET_KEY=your-secret-key
S3_BUCKET_NAME=vega-storage-bucket
S3_ENDPOINT_PUBLIC=https://vega-storage-bucket.s3.amazonaws.com

# Authentication
BETTER_AUTH_SECRET=your-very-secure-secret-key-here
NEXT_PUBLIC_BETTER_AUTH=true

# Environment
NODE_ENV=production
VERCEL_ENV=production
```

---

## 🚀 Quick Deploy Script

```bash
#!/bin/bash
# deploy-vega.sh
set -e

echo "🚀 Deploying Vega by Axion to AWS..."

# Update system
sudo apt update && sudo apt upgrade -y

# Install Docker
sudo apt install -y docker.io docker-compose-plugin
sudo usermod -aG docker $USER

# Install Node.js and Yarn
curl -fsSL https://deb.nodesource.com/setup_18.x | sudo -E bash -
sudo apt install -y nodejs
npm install -g yarn

# Install Nginx and Certbot
sudo apt install -y nginx certbot python3-certbot-nginx

# Clone repository
echo "📥 Cloning repository..."
git clone <your-repo-url> vega
cd vega

# Set up environment files
echo "⚙️  Setting up environment..."
cd docker
cp .env.example .env
echo "Edit docker/.env with your production settings"

cd ../web
cp .env.example .env.production
echo "Edit web/.env.production with your production settings"

cd ../valhalla/jawn
cp .env.example .env.production
echo "Edit valhalla/jawn/.env.production with your production settings"

# Start infrastructure services
echo "🐳 Starting infrastructure services..."
cd ../../docker
sudo docker compose up -d db redis clickhouse minio mailhog

# Install application dependencies
echo "📦 Installing dependencies..."
cd ../valhalla/jawn && yarn install
cd ../../web && yarn install

echo "✅ Deployment preparation complete!"
echo ""
echo "Next steps:"
echo "1. Edit environment files with your production settings"
echo "2. Set up your domain DNS to point to this server"
echo "3. Configure Nginx with SSL: sudo certbot --nginx -d yourdomain.com"
echo "4. Start services:"
echo "   - Backend: cd valhalla/jawn && yarn dev"
echo "   - Frontend: cd web && yarn dev:better-auth"
echo ""
echo "🌐 Your Vega instance will be available at https://yourdomain.com"
```

---

## 📋 Production Checklist

### Security
- [ ] Configure security groups (limit database ports to application servers only)
- [ ] Set up VPC with private subnets for databases
- [ ] Enable SSL/TLS everywhere
- [ ] Use secrets manager for sensitive data
- [ ] Configure WAF for web application firewall
- [ ] Set up MFA for AWS root account
- [ ] Regular security updates

### Monitoring & Logging
- [ ] Set up CloudWatch monitoring
- [ ] Configure application logs
- [ ] Set up alerting for critical metrics
- [ ] Monitor SSL certificate expiry
- [ ] Database performance monitoring

### Backup & Recovery
- [ ] Set up automated database backups
- [ ] Test backup restoration procedure
- [ ] Configure S3 versioning and lifecycle policies
- [ ] Document disaster recovery procedures

### Performance
- [ ] Set up CloudFront CDN
- [ ] Optimize database queries
- [ ] Configure caching strategies
- [ ] Monitor application performance
- [ ] Set up auto-scaling if needed

### Maintenance
- [ ] Schedule regular maintenance windows
- [ ] Set up automated security updates
- [ ] Monitor disk space and resource usage
- [ ] Plan for capacity scaling

---

## 🔧 Process Management (Production)

### Using PM2 for Process Management
```bash
# Install PM2
npm install -g pm2

# Create PM2 ecosystem file
cat > ecosystem.config.js << 'EOF'
module.exports = {
  apps: [
    {
      name: 'vega-backend',
      cwd: '/home/ubuntu/vega/valhalla/jawn',
      script: 'yarn',
      args: 'dev',
      env: {
        NODE_ENV: 'production'
      }
    },
    {
      name: 'vega-frontend',
      cwd: '/home/ubuntu/vega/web',
      script: 'yarn',
      args: 'dev:better-auth',
      env: {
        NODE_ENV: 'production'
      }
    }
  ]
};
EOF

# Start applications
pm2 start ecosystem.config.js
pm2 save
pm2 startup

# Monitor
pm2 monit
```

### Systemd Service Files (Alternative)
```bash
# Create systemd service for backend
sudo tee /etc/systemd/system/vega-backend.service << 'EOF'
[Unit]
Description=Vega Backend Service
After=network.target

[Service]
Type=simple
User=ubuntu
WorkingDirectory=/home/ubuntu/vega/valhalla/jawn
ExecStart=/usr/bin/yarn dev
Restart=on-failure
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
EOF

# Create systemd service for frontend
sudo tee /etc/systemd/system/vega-frontend.service << 'EOF'
[Unit]
Description=Vega Frontend Service
After=network.target

[Service]
Type=simple
User=ubuntu
WorkingDirectory=/home/ubuntu/vega/web
ExecStart=/usr/bin/yarn dev:better-auth
Restart=on-failure
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
EOF

# Enable and start services
sudo systemctl enable vega-backend vega-frontend
sudo systemctl start vega-backend vega-frontend
```

---

*This migration guide provides a comprehensive approach to deploying Vega by Axion on AWS with proper database setup, security, and production considerations.*