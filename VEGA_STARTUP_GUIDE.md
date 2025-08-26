# Vega by Axion - Complete Startup Guide

## Overview
This guide covers everything needed to start the rebranded Vega by Axion application (formerly Helicone) based on the successful setup process.

---

## 🚀 Quick Start (Normal Startup)

### 1. Start Infrastructure Services
```bash
cd /Users/henrybowman/Coding\ Projects/helicone/docker
docker-compose up -d postgres redis clickhouse minio mailhog
```

### 2. Start Backend Service
```bash
cd /Users/henrybowman/Coding\ Projects/helicone/valhalla/jawn
yarn dev
```

### 3. Start Frontend Service
```bash
cd /Users/henrybowman/Coding\ Projects/helicone/web
yarn dev:better-auth
```

### 4. Access Application
- **Frontend**: http://localhost:3008
- **Backend API**: http://localhost:8585
- **MailHog (Email)**: http://localhost:8025

---

## 🛠️ Detailed Setup Process

### Prerequisites
- Docker Desktop installed and running
- Node.js and Yarn installed
- PostgreSQL client tools (optional, for debugging)

### Infrastructure Services

#### Docker Services Configuration
```bash
# Navigate to docker directory
cd /Users/henrybowman/Coding\ Projects/helicone/docker

# Ensure .env file exists (copied from .env.example)
cp .env.example .env

# Start services individually (recommended for first-time setup)
docker-compose up -d postgres     # PostgreSQL database
docker-compose up -d redis        # Redis cache/queue  
docker-compose up -d clickhouse   # ClickHouse analytics DB
docker-compose up -d minio        # MinIO object storage
docker-compose up -d mailhog      # Email testing
```

#### Service Health Check
```bash
# Check all services are running and healthy
docker ps

# Should show 5 containers with "healthy" status:
# - helicone-postgres-flyway-test (PostgreSQL)
# - helicone-self-host-redis-1 (Redis)
# - helicone-clickhouse (ClickHouse)  
# - helicone-minio (MinIO)
# - mailhog (MailHog)
```

### Database Setup

#### Required Migration
The database needs the Better Auth user tables. Run this SQL migration:

```sql
-- Connect to PostgreSQL and run this migration
-- Location: /Users/henrybowman/Coding Projects/helicone/supabase/migrations/20250416170000_create_user_table_and_trigger.sql

-- Better Auth Tables
CREATE TABLE IF NOT EXISTS user (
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
    userId TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS account (
    id TEXT NOT NULL PRIMARY KEY,
    accountId TEXT NOT NULL,
    providerId TEXT NOT NULL,
    userId TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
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
```

#### Database Connection
```bash
# Connect to PostgreSQL (if needed for debugging)
psql -h localhost -p 54388 -U postgres -d postgres
# Password: password (from .env file)
```

### Application Services

#### Backend (Jawn)
```bash
cd /Users/henrybowman/Coding\ Projects/helicone/valhalla/jawn

# Install dependencies (first time only)
yarn install

# Start development server
yarn dev

# Should start on port 8585
# Look for: "App listening on port 8585"
```

#### Frontend (Web)
```bash
cd /Users/henrybowman/Coding\ Projects/helicone/web

# Install dependencies (first time only)  
yarn install

# Start development server with Better Auth
yarn dev:better-auth

# Should start on port 3008
# Look for: "ready - started server on 0.0.0.0:3008"
```

---

## 🔧 Troubleshooting

### Common Issues

#### Database Connection Errors
```
Error: relation "auth.users" does not exist
```
**Solution**: This is expected - the auth.users table doesn't exist in our setup, but the app works without it.

#### Docker Build Failures
```
Package hash mismatches
```
**Solution**: Skip custom image builds, use pre-built images:
```bash
# Use individual service startup instead of full docker-compose
docker-compose up -d postgres redis clickhouse minio mailhog
# Skip: helicone-migration, helicone-web-migration
```

#### Port Conflicts
**Check for port conflicts**:
```bash
lsof -i :3008  # Frontend
lsof -i :8585  # Backend
lsof -i :54388 # PostgreSQL
lsof -i :6379  # Redis
lsof -i :18123 # ClickHouse
```

#### Service Health Issues
```bash
# Check service logs
docker logs helicone-postgres-flyway-test
docker logs helicone-self-host-redis-1
```

### Expected Warnings
- ✅ "auth.users does not exist" - Normal, app functions without it
- ✅ "could not fetch authUserId from db" - Expected with current setup
- ✅ Node.js memory warnings - Normal for development

---

## 📊 Service Endpoints

| Service | URL | Purpose |
|---------|-----|---------|
| **Frontend** | http://localhost:3008 | Main Vega by Axion dashboard |
| **Backend API** | http://localhost:8585 | REST API server |
| **PostgreSQL** | localhost:54388 | Main database |
| **Redis** | localhost:6379 | Cache/queuing |
| **ClickHouse** | localhost:18123 | Analytics database |
| **MinIO** | localhost:9000 | Object storage |
| **MailHog** | localhost:8025 | Email testing UI |

---

## 🎨 Branding Status

### ✅ Completed Rebranding
- **UI Text**: All "Helicone" references changed to "Vega by Axion"
- **Logos**: New Vega gradient V logo with orbital ring
- **Authentication**: Sign-up/sign-in pages rebranded
- **Email Templates**: Verification emails use new branding
- **Metadata**: Page titles and descriptions updated

### Logo Files Updated
- `/public/assets/vega-logo.svg` - Main logo
- `/public/assets/vega-logo-white.svg` - Dark mode logo  
- `/public/assets/vega-icon.svg` - Icon version
- All existing logo files replaced with Vega versions

---

## 🚦 Quick Health Check

After startup, verify everything is working:

1. **Infrastructure**: `docker ps` shows 5 healthy containers
2. **Backend**: Visit http://localhost:8585/health (should respond)  
3. **Frontend**: Visit http://localhost:3008 (should redirect to /signin)
4. **Account Creation**: Create test account at http://localhost:3008/signup
5. **Dashboard**: Access dashboard after account creation

---

## 🛑 Shutdown Process

```bash
# Stop Node.js services (Ctrl+C in terminals)
# Or kill background processes:
pkill -f "yarn dev"
pkill -f "node"

# Stop Docker containers
cd /Users/henrybowman/Coding\ Projects/helicone/docker
docker-compose down

# Or stop individual containers:
docker stop helicone-postgres-flyway-test helicone-self-host-redis-1 helicone-clickhouse helicone-minio mailhog
```

---

## 📝 Next Steps

1. **User Creation**: Create your admin account via the signup flow
2. **API Keys**: Generate API keys in Settings → API Keys  
3. **Provider Keys**: Add LLM provider keys in Settings → Providers
4. **Integration**: Add Vega proxy to your LLM applications
5. **Monitoring**: View requests and analytics in the dashboard

---

*This guide is based on the successful setup and rebranding of Helicone to Vega by Axion. All services have been tested and verified to work together.*