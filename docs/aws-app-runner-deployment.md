# Complete AWS App Runner Deployment Guide for Vega/Helicone

This comprehensive guide walks you through deploying the Vega by Axion (formerly Helicone) LLM observability platform to AWS using App Runner and managed services. This approach provides enterprise-grade scalability, reliability, and cost-effectiveness.

## Table of Contents

1. [Overview & Architecture](#overview--architecture)
2. [Prerequisites](#prerequisites)
3. [Phase 1: Infrastructure Setup](#phase-1-infrastructure-setup)
4. [Phase 2: Database Migration](#phase-2-database-migration)
5. [Phase 3: Application Containerization](#phase-3-application-containerization)
6. [Phase 4: App Runner Deployment](#phase-4-app-runner-deployment)
7. [Phase 5: Configuration & Testing](#phase-5-configuration--testing)
8. [Phase 6: Production Optimization](#phase-6-production-optimization)
9. [Monitoring & Maintenance](#monitoring--maintenance)
10. [Cost Optimization](#cost-optimization)
11. [Troubleshooting](#troubleshooting)
12. [Security Considerations](#security-considerations)

---

## Overview & Architecture

### Current Architecture (Local Development)
Your application currently runs with:
- **Frontend**: Next.js app (port 3008)
- **Backend**: Express.js API with TSOA (port 8585)  
- **Databases**: PostgreSQL, ClickHouse, Redis
- **Storage**: MinIO object storage
- **Email**: MailHog for testing

### Target AWS Architecture
```
Internet → CloudFront CDN → App Runner (Web) → App Runner (API)
                                  ↓
RDS PostgreSQL ← → ElastiCache Redis → S3 Storage
                                  ↓
                          ClickHouse (EC2/Cloud)
                                  ↓
                              SES Email
```

### Why App Runner?

**Advantages:**
- **Container-native**: Perfect for your Docker-based setup
- **Auto-scaling**: Scales from 0 to handle traffic spikes
- **Serverless feel**: No EC2 management required
- **Built-in load balancing**: Handles distribution automatically
- **Simple CI/CD**: Direct integration with GitHub/ECR
- **Cost-effective**: Pay only for running containers
- **Fast cold starts**: Better than Lambda for web apps

**vs. Elastic Beanstalk:**
- EB is EC2-based (more overhead)
- EB requires more configuration
- App Runner is more modern for containerized apps
- App Runner has better auto-scaling for variable workloads

---

## Prerequisites

### Required AWS Services & Permissions
- AWS CLI configured with appropriate permissions
- Docker installed locally
- Access to AWS services:
  - App Runner
  - RDS (PostgreSQL)
  - ElastiCache (Redis)
  - S3
  - SES
  - CloudWatch
  - ECR (Elastic Container Registry)
  - VPC (for networking)

### Cost Estimation (Monthly)
- **App Runner**: $50-200 (based on usage)
- **RDS PostgreSQL**: $50-150 (db.t3.medium)
- **ElastiCache**: $30-80 (cache.t3.micro)
- **S3**: $10-50 (based on storage)
- **ClickHouse**: $100-300 (EC2 c5.large or Cloud)
- **Total**: ~$240-780/month for production workload

---

## Phase 1: Infrastructure Setup

### Step 1.1: Create VPC and Networking

Create a dedicated VPC for your application:

```bash
# Create VPC
aws ec2 create-vpc \
  --cidr-block 10.0.0.0/16 \
  --tag-specifications 'ResourceType=vpc,Tags=[{Key=Name,Value=vega-vpc}]'

# Note the VPC ID from the response
export VPC_ID="vpc-xxxxxxxxx"

# Create public subnets (for App Runner VPC connector)
aws ec2 create-subnet \
  --vpc-id $VPC_ID \
  --cidr-block 10.0.1.0/24 \
  --availability-zone us-east-1a \
  --tag-specifications 'ResourceType=subnet,Tags=[{Key=Name,Value=vega-public-1a}]'

aws ec2 create-subnet \
  --vpc-id $VPC_ID \
  --cidr-block 10.0.2.0/24 \
  --availability-zone us-east-1b \
  --tag-specifications 'ResourceType=subnet,Tags=[{Key=Name,Value=vega-public-1b}]'

# Create private subnets (for databases)
aws ec2 create-subnet \
  --vpc-id $VPC_ID \
  --cidr-block 10.0.3.0/24 \
  --availability-zone us-east-1a \
  --tag-specifications 'ResourceType=subnet,Tags=[{Key=Name,Value=vega-private-1a}]'

aws ec2 create-subnet \
  --vpc-id $VPC_ID \
  --cidr-block 10.0.4.0/24 \
  --availability-zone us-east-1b \
  --tag-specifications 'ResourceType=subnet,Tags=[{Key=Name,Value=vega-private-1b}]'

# Create Internet Gateway
aws ec2 create-internet-gateway \
  --tag-specifications 'ResourceType=internet-gateway,Tags=[{Key=Name,Value=vega-igw}]'

export IGW_ID="igw-xxxxxxxxx"

# Attach IGW to VPC
aws ec2 attach-internet-gateway \
  --internet-gateway-id $IGW_ID \
  --vpc-id $VPC_ID

# Create route table for public subnets
aws ec2 create-route-table \
  --vpc-id $VPC_ID \
  --tag-specifications 'ResourceType=route-table,Tags=[{Key=Name,Value=vega-public-rt}]'

export PUBLIC_RT_ID="rtb-xxxxxxxxx"

# Add route to internet gateway
aws ec2 create-route \
  --route-table-id $PUBLIC_RT_ID \
  --destination-cidr-block 0.0.0.0/0 \
  --gateway-id $IGW_ID
```

### Step 1.2: Create Security Groups

```bash
# Security group for App Runner VPC Connector
aws ec2 create-security-group \
  --group-name vega-apprunner-sg \
  --description "Security group for Vega App Runner" \
  --vpc-id $VPC_ID

export APPRUNNER_SG_ID="sg-xxxxxxxxx"

# Security group for RDS
aws ec2 create-security-group \
  --group-name vega-rds-sg \
  --description "Security group for Vega RDS" \
  --vpc-id $VPC_ID

export RDS_SG_ID="sg-xxxxxxxxx"

# Allow App Runner to access RDS
aws ec2 authorize-security-group-ingress \
  --group-id $RDS_SG_ID \
  --protocol tcp \
  --port 5432 \
  --source-group $APPRUNNER_SG_ID

# Security group for ElastiCache
aws ec2 create-security-group \
  --group-name vega-elasticache-sg \
  --description "Security group for Vega ElastiCache" \
  --vpc-id $VPC_ID

export ELASTICACHE_SG_ID="sg-xxxxxxxxx"

# Allow App Runner to access ElastiCache
aws ec2 authorize-security-group-ingress \
  --group-id $ELASTICACHE_SG_ID \
  --protocol tcp \
  --port 6379 \
  --source-group $APPRUNNER_SG_ID
```

### Step 1.3: Create S3 Buckets

```bash
# Create S3 bucket for request/response storage
aws s3 mb s3://vega-request-response-storage-$(date +%s) --region us-east-1

# Create S3 bucket for assets
aws s3 mb s3://vega-assets-$(date +%s) --region us-east-1

# Note: Replace with your actual bucket names in subsequent commands
export REQUEST_RESPONSE_BUCKET="vega-request-response-storage-xxxxxxxxx"
export ASSETS_BUCKET="vega-assets-xxxxxxxxx"

# Configure CORS for the buckets
cat > cors-config.json << EOF
{
    "CORSRules": [
        {
            "AllowedHeaders": ["*"],
            "AllowedMethods": ["GET", "PUT", "POST", "DELETE", "HEAD"],
            "AllowedOrigins": ["*"],
            "ExposeHeaders": ["ETag"],
            "MaxAgeSeconds": 3000
        }
    ]
}
EOF

aws s3api put-bucket-cors \
  --bucket $REQUEST_RESPONSE_BUCKET \
  --cors-configuration file://cors-config.json

aws s3api put-bucket-cors \
  --bucket $ASSETS_BUCKET \
  --cors-configuration file://cors-config.json
```

### Step 1.4: Setup RDS PostgreSQL

```bash
# Create DB subnet group
aws rds create-db-subnet-group \
  --db-subnet-group-name vega-db-subnet-group \
  --db-subnet-group-description "Subnet group for Vega database" \
  --subnet-ids subnet-xxxxxxxxx subnet-yyyyyyyyy  # Replace with your private subnet IDs

# Create RDS instance
aws rds create-db-instance \
  --db-instance-identifier vega-postgres \
  --db-instance-class db.t3.medium \
  --engine postgres \
  --engine-version 15.8 \
  --master-username postgres \
  --master-user-password 'YourSecurePassword123!' \
  --allocated-storage 100 \
  --storage-type gp2 \
  --vpc-security-group-ids $RDS_SG_ID \
  --db-subnet-group-name vega-db-subnet-group \
  --backup-retention-period 7 \
  --storage-encrypted \
  --multi-az \
  --db-name vega_production

# Wait for RDS to be available (this takes 10-15 minutes)
aws rds wait db-instance-available --db-instance-identifier vega-postgres

# Get RDS endpoint
export RDS_ENDPOINT=$(aws rds describe-db-instances \
  --db-instance-identifier vega-postgres \
  --query 'DBInstances[0].Endpoint.Address' \
  --output text)

echo "RDS Endpoint: $RDS_ENDPOINT"
```

### Step 1.5: Setup ElastiCache Redis

```bash
# Create ElastiCache subnet group
aws elasticache create-cache-subnet-group \
  --cache-subnet-group-name vega-cache-subnet-group \
  --cache-subnet-group-description "Subnet group for Vega cache" \
  --subnet-ids subnet-xxxxxxxxx subnet-yyyyyyyyy  # Replace with your private subnet IDs

# Create Redis cluster
aws elasticache create-replication-group \
  --replication-group-id vega-redis \
  --description "Vega Redis cluster" \
  --num-cache-clusters 2 \
  --cache-node-type cache.t3.micro \
  --engine redis \
  --engine-version 7.0 \
  --cache-parameter-group default.redis7 \
  --cache-subnet-group-name vega-cache-subnet-group \
  --security-group-ids $ELASTICACHE_SG_ID \
  --at-rest-encryption-enabled \
  --transit-encryption-enabled

# Wait for Redis to be available
aws elasticache wait replication-group-available --replication-group-id vega-redis

# Get Redis endpoint
export REDIS_ENDPOINT=$(aws elasticache describe-replication-groups \
  --replication-group-id vega-redis \
  --query 'ReplicationGroups[0].NodeGroups[0].PrimaryEndpoint.Address' \
  --output text)

echo "Redis Endpoint: $REDIS_ENDPOINT"
```

### Step 1.6: Setup ClickHouse

**Option A: ClickHouse Cloud (Recommended)**

1. Sign up at https://clickhouse.com/cloud
2. Create a new service in your preferred region
3. Note the connection details (host, port, username, password)
4. Configure IP allowlist to include your VPC CIDR (10.0.0.0/16)

**Option B: Self-hosted on EC2**

```bash
# Launch EC2 instance for ClickHouse
aws ec2 run-instances \
  --image-id ami-0c02fb55956c7d316 \  # Amazon Linux 2
  --count 1 \
  --instance-type c5.large \
  --key-name your-key-pair \
  --security-group-ids $CLICKHOUSE_SG_ID \
  --subnet-id subnet-xxxxxxxxx \  # Private subnet
  --user-data file://clickhouse-userdata.sh \
  --tag-specifications 'ResourceType=instance,Tags=[{Key=Name,Value=vega-clickhouse}]'
```

Create `clickhouse-userdata.sh`:
```bash
#!/bin/bash
yum update -y
yum install -y docker
systemctl start docker
systemctl enable docker
usermod -a -G docker ec2-user

# Run ClickHouse
docker run -d \
  --name clickhouse-server \
  --ulimit nofile=262144:262144 \
  -p 8123:8123 \
  -p 9000:9000 \
  -v /opt/clickhouse:/var/lib/clickhouse \
  clickhouse/clickhouse-server:24.3.13.40
```

### Step 1.7: Setup SES for Email

```bash
# Verify your domain for SES
aws ses verify-domain-identity --domain yourdomain.com

# Verify your email address for testing
aws ses verify-email-identity --email-address admin@yourdomain.com

# Create configuration set
aws ses create-configuration-set --configuration-set Name=vega-emails

# Move out of SES sandbox (requires AWS support request)
# This allows sending to any email address, not just verified ones
```

---

## Phase 2: Database Migration

### Step 2.1: Export Local Data

```bash
# Connect to your local PostgreSQL and export schema + data
cd /Users/henrybowman/Coding\ Projects/helicone

# Export schema
docker exec helicone-postgres-flyway-test pg_dump \
  -h localhost -p 5432 -U postgres -d postgres \
  --schema-only --no-owner --no-privileges > schema_export.sql

# Export data (optional - for existing data)
docker exec helicone-postgres-flyway-test pg_dump \
  -h localhost -p 5432 -U postgres -d postgres \
  --data-only --no-owner --no-privileges > data_export.sql
```

### Step 2.2: Apply Better Auth Migration

Create migration file for Better Auth tables:

```sql
-- better_auth_migration.sql
-- Better Auth Tables for AWS RDS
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

-- Create indexes for performance
CREATE INDEX IF NOT EXISTS idx_session_userid ON session(userId);
CREATE INDEX IF NOT EXISTS idx_session_token ON session(token);
CREATE INDEX IF NOT EXISTS idx_account_userid ON account(userId);
CREATE INDEX IF NOT EXISTS idx_verification_identifier ON verification(identifier);
```

### Step 2.3: Import to RDS

```bash
# Connect to RDS and import schema
psql "postgresql://postgres:YourSecurePassword123!@$RDS_ENDPOINT:5432/vega_production" \
  -f schema_export.sql

# Import Better Auth tables
psql "postgresql://postgres:YourSecurePassword123!@$RDS_ENDPOINT:5432/vega_production" \
  -f better_auth_migration.sql

# Import existing data (if needed)
# psql "postgresql://postgres:YourSecurePassword123!@$RDS_ENDPOINT:5432/vega_production" \
#   -f data_export.sql
```

### Step 2.4: Setup ClickHouse Schema

```bash
# Connect to ClickHouse and run migrations
# If using ClickHouse Cloud:
clickhouse-client --host your-clickhouse-host \
  --port 9440 \
  --user your-username \
  --password your-password \
  --secure \
  --query "CREATE DATABASE IF NOT EXISTS vega_analytics"

# Run all ClickHouse migrations from your local setup
for migration in clickhouse/migrations/*.sql; do
  echo "Running migration: $migration"
  clickhouse-client --host your-clickhouse-host \
    --port 9440 \
    --user your-username \
    --password your-password \
    --secure \
    --database vega_analytics \
    --queries-file "$migration"
done
```

---

## Phase 3: Application Containerization

### Step 3.1: Create ECR Repositories

```bash
# Create ECR repository for web app
aws ecr create-repository --repository-name vega-web --region us-east-1

# Create ECR repository for API
aws ecr create-repository --repository-name vega-api --region us-east-1

# Get login token for ECR
aws ecr get-login-password --region us-east-1 | \
  docker login --username AWS --password-stdin \
  123456789012.dkr.ecr.us-east-1.amazonaws.com  # Replace with your account ID
```

### Step 3.2: Create Dockerfiles

Create `docker/Dockerfile.web.production`:
```dockerfile
FROM node:20-alpine AS base

# Install dependencies only when needed
FROM base AS deps
RUN apk add --no-cache libc6-compat
WORKDIR /app

# Copy package files
COPY web/package.json web/yarn.lock* web/package-lock.json* web/pnpm-lock.yaml* ./
RUN \
  if [ -f yarn.lock ]; then yarn install --frozen-lockfile --production; \
  elif [ -f package-lock.json ]; then npm ci --only=production; \
  elif [ -f pnpm-lock.yaml ]; then yarn global add pnpm && pnpm i --frozen-lockfile --prod; \
  else echo "Lockfile not found." && exit 1; \
  fi

# Rebuild the source code only when needed
FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules

# Copy source code
COPY web/ ./
COPY packages/ ../packages/

# Set build environment variables
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

# Build the application
RUN yarn build

# Production image, copy all the files and run next
FROM base AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

RUN addgroup --system --gid 1001 nodejs
RUN adduser --system --uid 1001 nextjs

# Copy built application
COPY --from=builder /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

USER nextjs

EXPOSE 3000

ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

CMD ["node", "server.js"]
```

Create `docker/Dockerfile.api.production`:
```dockerfile
FROM node:20-alpine AS base

# Install dependencies
FROM base AS deps
RUN apk add --no-cache libc6-compat python3 make g++
WORKDIR /app

# Copy package files for all required packages
COPY valhalla/jawn/package.json valhalla/jawn/yarn.lock ./jawn/
COPY packages/cost/package.json ./packages/cost/
COPY packages/llm-mapper/package.json ./packages/llm-mapper/
COPY packages/prompts/package.json ./packages/prompts/
COPY package.json yarn.lock ./

# Install dependencies
RUN yarn install --frozen-lockfile --production

# Build stage
FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/jawn/node_modules ./jawn/node_modules

# Copy source code
COPY valhalla/ ./valhalla/
COPY packages/ ./packages/
COPY shared/ ./shared/
COPY package.json yarn.lock ./

# Build the application
WORKDIR /app/valhalla/jawn
RUN yarn build

# Production image
FROM base AS runner
WORKDIR /app

RUN addgroup --system --gid 1001 nodejs
RUN adduser --system --uid 1001 nodejs

# Copy built application
COPY --from=builder --chown=nodejs:nodejs /app/valhalla/jawn/dist ./
COPY --from=builder --chown=nodejs:nodejs /app/valhalla/jawn/package.json ./
COPY --from=deps --chown=nodejs:nodejs /app/jawn/node_modules ./node_modules

USER nodejs

EXPOSE 8585

ENV NODE_ENV=production
ENV PORT=8585

CMD ["node", "index.js"]
```

### Step 3.3: Build and Push Images

```bash
# Get your AWS account ID
export AWS_ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
export ECR_URI="$AWS_ACCOUNT_ID.dkr.ecr.us-east-1.amazonaws.com"

# Build and push web image
docker build -f docker/Dockerfile.web.production -t vega-web .
docker tag vega-web:latest $ECR_URI/vega-web:latest
docker push $ECR_URI/vega-web:latest

# Build and push API image
docker build -f docker/Dockerfile.api.production -t vega-api .
docker tag vega-api:latest $ECR_URI/vega-api:latest
docker push $ECR_URI/vega-api:latest
```

### Step 3.4: Create App Runner VPC Connector

```bash
# Create VPC Connector for App Runner
aws apprunner create-vpc-connector \
  --vpc-connector-name vega-vpc-connector \
  --subnets subnet-xxxxxxxxx subnet-yyyyyyyyy \  # Your public subnet IDs
  --security-groups $APPRUNNER_SG_ID \
  --tags Key=Application,Value=Vega

# Wait for VPC connector to be available
export VPC_CONNECTOR_ARN=$(aws apprunner list-vpc-connectors \
  --query 'VpcConnectors[?VpcConnectorName==`vega-vpc-connector`].VpcConnectorArn' \
  --output text)

echo "VPC Connector ARN: $VPC_CONNECTOR_ARN"
```

---

## Phase 4: App Runner Deployment

### Step 4.1: Create IAM Roles

Create `apprunner-service-role.json`:
```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": {
        "Service": "build.apprunner.amazonaws.com"
      },
      "Action": "sts:AssumeRole"
    }
  ]
}
```

Create `apprunner-instance-role.json`:
```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": {
        "Service": "tasks.apprunner.amazonaws.com"
      },
      "Action": "sts:AssumeRole"
    }
  ]
}
```

```bash
# Create service role for App Runner
aws iam create-role \
  --role-name VegaAppRunnerServiceRole \
  --assume-role-policy-document file://apprunner-service-role.json

# Attach ECR access policy
aws iam attach-role-policy \
  --role-name VegaAppRunnerServiceRole \
  --policy-arn arn:aws:iam::aws:policy/service-role/AppRunnerServicePolicyForECRAccess

# Create instance role for runtime permissions
aws iam create-role \
  --role-name VegaAppRunnerInstanceRole \
  --assume-role-policy-document file://apprunner-instance-role.json

# Create custom policy for S3, SES, etc.
cat > vega-permissions-policy.json << EOF
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": [
        "s3:GetObject",
        "s3:PutObject",
        "s3:DeleteObject",
        "s3:ListBucket"
      ],
      "Resource": [
        "arn:aws:s3:::$REQUEST_RESPONSE_BUCKET",
        "arn:aws:s3:::$REQUEST_RESPONSE_BUCKET/*",
        "arn:aws:s3:::$ASSETS_BUCKET",
        "arn:aws:s3:::$ASSETS_BUCKET/*"
      ]
    },
    {
      "Effect": "Allow",
      "Action": [
        "ses:SendEmail",
        "ses:SendRawEmail"
      ],
      "Resource": "*"
    }
  ]
}
EOF

# Create and attach the custom policy
aws iam create-policy \
  --policy-name VegaAppPermissions \
  --policy-document file://vega-permissions-policy.json

aws iam attach-role-policy \
  --role-name VegaAppRunnerInstanceRole \
  --policy-arn arn:aws:iam::$AWS_ACCOUNT_ID:policy/VegaAppPermissions
```

### Step 4.2: Create App Runner Configuration Files

Create `apprunner-api-config.yaml`:
```yaml
version: 1.0
runtime: docker
build:
  commands:
    build:
      - echo "No build commands needed for pre-built container"
run:
  runtime-version: latest
  command: node index.js
  network:
    port: 8585
    env: PORT
  env:
    - name: NODE_ENV
      value: "production"
    - name: PORT
      value: "8585"
    - name: DATABASE_URL
      value: "postgresql://postgres:YourSecurePassword123!@REPLACE_RDS_ENDPOINT:5432/vega_production"
    - name: REDIS_URL
      value: "redis://REPLACE_REDIS_ENDPOINT:6379"
    - name: CLICKHOUSE_HOST
      value: "REPLACE_CLICKHOUSE_HOST"
    - name: CLICKHOUSE_USER
      value: "REPLACE_CLICKHOUSE_USER"
    - name: CLICKHOUSE_PASSWORD
      value: "REPLACE_CLICKHOUSE_PASSWORD"
    - name: S3_ENDPOINT
      value: "https://s3.us-east-1.amazonaws.com"
    - name: S3_BUCKET_NAME
      value: "REPLACE_REQUEST_RESPONSE_BUCKET"
    - name: BETTER_AUTH_SECRET
      value: "REPLACE_WITH_SECURE_SECRET"
    - name: SMTP_HOST
      value: "email-smtp.us-east-1.amazonaws.com"
    - name: SMTP_PORT
      value: "587"
    - name: SMTP_USER
      value: "REPLACE_WITH_SES_SMTP_USER"
    - name: SMTP_PASSWORD
      value: "REPLACE_WITH_SES_SMTP_PASSWORD"
```

Create `apprunner-web-config.yaml`:
```yaml
version: 1.0
runtime: docker
build:
  commands:
    build:
      - echo "No build commands needed for pre-built container"
run:
  runtime-version: latest
  command: node server.js
  network:
    port: 3000
    env: PORT
  env:
    - name: NODE_ENV
      value: "production"
    - name: PORT
      value: "3000"
    - name: NEXT_PUBLIC_HELICONE_JAWN_SERVICE
      value: "https://REPLACE_API_URL"
    - name: DATABASE_URL
      value: "postgresql://postgres:YourSecurePassword123!@REPLACE_RDS_ENDPOINT:5432/vega_production"
    - name: CLICKHOUSE_HOST
      value: "REPLACE_CLICKHOUSE_HOST"
    - name: BETTER_AUTH_SECRET
      value: "REPLACE_WITH_SECURE_SECRET"
    - name: VERCEL_ENV
      value: "production"
```

### Step 4.3: Deploy API Service

```bash
# Replace placeholders in API config
sed -i "s/REPLACE_RDS_ENDPOINT/$RDS_ENDPOINT/g" apprunner-api-config.yaml
sed -i "s/REPLACE_REDIS_ENDPOINT/$REDIS_ENDPOINT/g" apprunner-api-config.yaml
sed -i "s/REPLACE_CLICKHOUSE_HOST/your-clickhouse-host/g" apprunner-api-config.yaml
sed -i "s/REPLACE_CLICKHOUSE_USER/your-clickhouse-user/g" apprunner-api-config.yaml
sed -i "s/REPLACE_CLICKHOUSE_PASSWORD/your-clickhouse-password/g" apprunner-api-config.yaml
sed -i "s/REPLACE_REQUEST_RESPONSE_BUCKET/$REQUEST_RESPONSE_BUCKET/g" apprunner-api-config.yaml
sed -i "s/REPLACE_WITH_SECURE_SECRET/$(openssl rand -hex 32)/g" apprunner-api-config.yaml

# Create App Runner service for API
aws apprunner create-service \
  --service-name vega-api \
  --source-configuration '{
    "ImageRepository": {
      "ImageIdentifier": "'$ECR_URI'/vega-api:latest",
      "ImageConfiguration": {
        "Port": "8585",
        "RuntimeEnvironmentVariables": {
          "NODE_ENV": "production",
          "PORT": "8585",
          "DATABASE_URL": "postgresql://postgres:YourSecurePassword123!@'$RDS_ENDPOINT':5432/vega_production",
          "REDIS_URL": "redis://'$REDIS_ENDPOINT':6379"
        }
      },
      "ImageRepositoryType": "ECR"
    },
    "AutoDeploymentsEnabled": false
  }' \
  --instance-configuration '{
    "Cpu": "1024",
    "Memory": "2048",
    "InstanceRoleArn": "arn:aws:iam::'$AWS_ACCOUNT_ID':role/VegaAppRunnerInstanceRole"
  }' \
  --network-configuration '{
    "EgressConfiguration": {
      "EgressType": "VPC",
      "VpcConnectorArn": "'$VPC_CONNECTOR_ARN'"
    }
  }' \
  --tags Key=Application,Value=Vega,Key=Service,Value=API

# Wait for service to be running
aws apprunner wait service-running --service-arn $(aws apprunner list-services \
  --query 'ServiceSummaryList[?ServiceName==`vega-api`].ServiceArn' \
  --output text)

# Get API service URL
export API_SERVICE_URL=$(aws apprunner describe-service \
  --service-arn $(aws apprunner list-services \
    --query 'ServiceSummaryList[?ServiceName==`vega-api`].ServiceArn' \
    --output text) \
  --query 'Service.ServiceUrl' \
  --output text)

echo "API Service URL: https://$API_SERVICE_URL"
```

### Step 4.4: Deploy Web Service

```bash
# Replace placeholders in web config
sed -i "s/REPLACE_API_URL/$API_SERVICE_URL/g" apprunner-web-config.yaml
sed -i "s/REPLACE_RDS_ENDPOINT/$RDS_ENDPOINT/g" apprunner-web-config.yaml

# Create App Runner service for web
aws apprunner create-service \
  --service-name vega-web \
  --source-configuration '{
    "ImageRepository": {
      "ImageIdentifier": "'$ECR_URI'/vega-web:latest",
      "ImageConfiguration": {
        "Port": "3000",
        "RuntimeEnvironmentVariables": {
          "NODE_ENV": "production",
          "PORT": "3000",
          "NEXT_PUBLIC_HELICONE_JAWN_SERVICE": "https://'$API_SERVICE_URL'",
          "DATABASE_URL": "postgresql://postgres:YourSecurePassword123!@'$RDS_ENDPOINT':5432/vega_production"
        }
      },
      "ImageRepositoryType": "ECR"
    },
    "AutoDeploymentsEnabled": false
  }' \
  --instance-configuration '{
    "Cpu": "1024",
    "Memory": "2048",
    "InstanceRoleArn": "arn:aws:iam::'$AWS_ACCOUNT_ID':role/VegaAppRunnerInstanceRole"
  }' \
  --network-configuration '{
    "EgressConfiguration": {
      "EgressType": "VPC",
      "VpcConnectorArn": "'$VPC_CONNECTOR_ARN'"
    }
  }' \
  --tags Key=Application,Value=Vega,Key=Service,Value=Web

# Wait for service to be running
aws apprunner wait service-running --service-arn $(aws apprunner list-services \
  --query 'ServiceSummaryList[?ServiceName==`vega-web`].ServiceArn' \
  --output text)

# Get web service URL
export WEB_SERVICE_URL=$(aws apprunner describe-service \
  --service-arn $(aws apprunner list-services \
    --query 'ServiceSummaryList[?ServiceName==`vega-web`].ServiceArn' \
    --output text) \
  --query 'Service.ServiceUrl' \
  --output text)

echo "Web Service URL: https://$WEB_SERVICE_URL"
```

---

## Phase 5: Configuration & Testing

### Step 5.1: Configure Custom Domain (Optional)

```bash
# Create custom domain for your web service
aws apprunner associate-custom-domain \
  --service-arn $(aws apprunner list-services \
    --query 'ServiceSummaryList[?ServiceName==`vega-web`].ServiceArn' \
    --output text) \
  --domain-name app.yourdomain.com

# Create custom domain for your API service
aws apprunner associate-custom-domain \
  --service-arn $(aws apprunner list-services \
    --query 'ServiceSummaryList[?ServiceName==`vega-api`].ServiceArn' \
    --output text) \
  --domain-name api.yourdomain.com
```

Add DNS records as shown in the App Runner console for domain validation.

### Step 5.2: Health Check Testing

```bash
# Test API health endpoint
curl -f "https://$API_SERVICE_URL/health" || echo "API health check failed"

# Test web service
curl -f "https://$WEB_SERVICE_URL" || echo "Web service check failed"

# Test database connectivity through API
curl -f "https://$API_SERVICE_URL/v1/organization" \
  -H "Authorization: Bearer test-key" || echo "Database connectivity failed"
```

### Step 5.3: Environment Variable Updates

Update any hardcoded URLs in your application:

```bash
# Update web service with correct API URL
aws apprunner update-service \
  --service-arn $(aws apprunner list-services \
    --query 'ServiceSummaryList[?ServiceName==`vega-web`].ServiceArn' \
    --output text) \
  --source-configuration '{
    "ImageRepository": {
      "ImageIdentifier": "'$ECR_URI'/vega-web:latest",
      "ImageConfiguration": {
        "Port": "3000",
        "RuntimeEnvironmentVariables": {
          "NODE_ENV": "production",
          "PORT": "3000",
          "NEXT_PUBLIC_HELICONE_JAWN_SERVICE": "https://'$API_SERVICE_URL'",
          "DATABASE_URL": "postgresql://postgres:YourSecurePassword123!@'$RDS_ENDPOINT':5432/vega_production",
          "BETTER_AUTH_SECRET": "'$(openssl rand -hex 32)'"
        }
      },
      "ImageRepositoryType": "ECR"
    }
  }'
```

### Step 5.4: Smoke Testing

Create a test script `test-deployment.sh`:
```bash
#!/bin/bash

WEB_URL="https://$WEB_SERVICE_URL"
API_URL="https://$API_SERVICE_URL"

echo "Testing Vega deployment..."

# Test web service
echo "Testing web service..."
if curl -sf "$WEB_URL" > /dev/null; then
  echo "✓ Web service is responding"
else
  echo "✗ Web service is not responding"
fi

# Test API service
echo "Testing API service..."
if curl -sf "$API_URL/health" > /dev/null; then
  echo "✓ API service health check passed"
else
  echo "✗ API service health check failed"
fi

# Test signup flow
echo "Testing signup page..."
if curl -sf "$WEB_URL/signup" > /dev/null; then
  echo "✓ Signup page is accessible"
else
  echo "✗ Signup page is not accessible"
fi

# Test signin flow
echo "Testing signin page..."
if curl -sf "$WEB_URL/signin" > /dev/null; then
  echo "✓ Signin page is accessible"
else
  echo "✗ Signin page is not accessible"
fi

echo "Smoke testing completed"
```

---

## Phase 6: Production Optimization

### Step 6.1: Auto Scaling Configuration

```bash
# Update API service with auto-scaling
aws apprunner update-service \
  --service-arn $(aws apprunner list-services \
    --query 'ServiceSummaryList[?ServiceName==`vega-api`].ServiceArn' \
    --output text) \
  --auto-scaling-configuration-arn $(aws apprunner create-auto-scaling-configuration \
    --auto-scaling-configuration-name vega-api-autoscaling \
    --max-concurrency 100 \
    --max-size 10 \
    --min-size 1 \
    --tags Key=Application,Value=Vega \
    --query 'AutoScalingConfiguration.AutoScalingConfigurationArn' \
    --output text)

# Update web service with auto-scaling
aws apprunner update-service \
  --service-arn $(aws apprunner list-services \
    --query 'ServiceSummaryList[?ServiceName==`vega-web`].ServiceArn' \
    --output text) \
  --auto-scaling-configuration-arn $(aws apprunner create-auto-scaling-configuration \
    --auto-scaling-configuration-name vega-web-autoscaling \
    --max-concurrency 200 \
    --max-size 5 \
    --min-size 1 \
    --tags Key=Application,Value=Vega \
    --query 'AutoScalingConfiguration.AutoScalingConfigurationArn' \
    --output text)
```

### Step 6.2: CloudFront CDN Setup

```bash
# Create CloudFront distribution for web service
cat > cloudfront-distribution.json << EOF
{
  "CallerReference": "vega-cdn-$(date +%s)",
  "Comment": "Vega Web Application CDN",
  "DefaultCacheBehavior": {
    "TargetOriginId": "vega-web-origin",
    "ViewerProtocolPolicy": "redirect-to-https",
    "AllowedMethods": {
      "Quantity": 7,
      "Items": ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"],
      "CachedMethods": {
        "Quantity": 2,
        "Items": ["GET", "HEAD"]
      }
    },
    "ForwardedValues": {
      "QueryString": true,
      "Cookies": {
        "Forward": "all"
      },
      "Headers": {
        "Quantity": 1,
        "Items": ["Authorization"]
      }
    },
    "MinTTL": 0,
    "DefaultTTL": 86400,
    "MaxTTL": 31536000,
    "Compress": true
  },
  "Origins": {
    "Quantity": 1,
    "Items": [
      {
        "Id": "vega-web-origin",
        "DomainName": "$WEB_SERVICE_URL",
        "CustomOriginConfig": {
          "HTTPPort": 443,
          "HTTPSPort": 443,
          "OriginProtocolPolicy": "https-only",
          "OriginSslProtocols": {
            "Quantity": 1,
            "Items": ["TLSv1.2"]
          }
        }
      }
    ]
  },
  "Enabled": true,
  "PriceClass": "PriceClass_100"
}
EOF

# Create CloudFront distribution
aws cloudfront create-distribution \
  --distribution-config file://cloudfront-distribution.json
```

### Step 6.3: WAF Protection

```bash
# Create WAF web ACL
aws wafv2 create-web-acl \
  --scope CLOUDFRONT \
  --default-action Allow={} \
  --rules '[
    {
      "Name": "AWSManagedRulesCommonRuleSet",
      "Priority": 1,
      "OverrideAction": {"None": {}},
      "Statement": {
        "ManagedRuleGroupStatement": {
          "VendorName": "AWS",
          "Name": "AWSManagedRulesCommonRuleSet"
        }
      },
      "VisibilityConfig": {
        "SampledRequestsEnabled": true,
        "CloudWatchMetricsEnabled": true,
        "MetricName": "CommonRuleSetMetric"
      }
    },
    {
      "Name": "AWSManagedRulesKnownBadInputsRuleSet",
      "Priority": 2,
      "OverrideAction": {"None": {}},
      "Statement": {
        "ManagedRuleGroupStatement": {
          "VendorName": "AWS",
          "Name": "AWSManagedRulesKnownBadInputsRuleSet"
        }
      },
      "VisibilityConfig": {
        "SampledRequestsEnabled": true,
        "CloudWatchMetricsEnabled": true,
        "MetricName": "KnownBadInputsRuleSetMetric"
      }
    }
  ]' \
  --visibility-config SampledRequestsEnabled=true,CloudWatchMetricsEnabled=true,MetricName=VegaWebACL \
  --name vega-web-acl \
  --region us-east-1
```

### Step 6.4: Backup Strategy

```bash
# Enable automated RDS backups (already configured)
# Configure S3 versioning for data protection
aws s3api put-bucket-versioning \
  --bucket $REQUEST_RESPONSE_BUCKET \
  --versioning-configuration Status=Enabled

aws s3api put-bucket-versioning \
  --bucket $ASSETS_BUCKET \
  --versioning-configuration Status=Enabled

# Configure lifecycle policies
cat > s3-lifecycle-policy.json << EOF
{
  "Rules": [
    {
      "ID": "DeleteOldVersions",
      "Status": "Enabled",
      "Filter": {},
      "NoncurrentVersionExpiration": {
        "NoncurrentDays": 30
      }
    },
    {
      "ID": "IncompleteMultipartUploads",
      "Status": "Enabled",
      "Filter": {},
      "AbortIncompleteMultipartUpload": {
        "DaysAfterInitiation": 1
      }
    }
  ]
}
EOF

aws s3api put-bucket-lifecycle-configuration \
  --bucket $REQUEST_RESPONSE_BUCKET \
  --lifecycle-configuration file://s3-lifecycle-policy.json
```

---

## Monitoring & Maintenance

### CloudWatch Dashboards

```bash
# Create CloudWatch dashboard
cat > vega-dashboard.json << EOF
{
  "widgets": [
    {
      "type": "metric",
      "properties": {
        "metrics": [
          ["AWS/AppRunner", "RequestCount", "ServiceName", "vega-web"],
          [".", "ResponseTime", ".", "."],
          [".", "4xxStatusResponses", ".", "."],
          [".", "5xxStatusResponses", ".", "."]
        ],
        "period": 300,
        "stat": "Average",
        "region": "us-east-1",
        "title": "Web Service Metrics"
      }
    },
    {
      "type": "metric",
      "properties": {
        "metrics": [
          ["AWS/AppRunner", "RequestCount", "ServiceName", "vega-api"],
          [".", "ResponseTime", ".", "."],
          [".", "4xxStatusResponses", ".", "."],
          [".", "5xxStatusResponses", ".", "."]
        ],
        "period": 300,
        "stat": "Average",
        "region": "us-east-1",
        "title": "API Service Metrics"
      }
    },
    {
      "type": "metric",
      "properties": {
        "metrics": [
          ["AWS/RDS", "CPUUtilization", "DBInstanceIdentifier", "vega-postgres"],
          [".", "DatabaseConnections", ".", "."],
          [".", "FreeableMemory", ".", "."]
        ],
        "period": 300,
        "stat": "Average",
        "region": "us-east-1",
        "title": "Database Metrics"
      }
    }
  ]
}
EOF

aws cloudwatch put-dashboard \
  --dashboard-name VegaApplicationDashboard \
  --dashboard-body file://vega-dashboard.json
```

### Alerting Setup

```bash
# Create SNS topic for alerts
export SNS_TOPIC_ARN=$(aws sns create-topic \
  --name vega-alerts \
  --query 'TopicArn' \
  --output text)

# Subscribe your email to alerts
aws sns subscribe \
  --topic-arn $SNS_TOPIC_ARN \
  --protocol email \
  --notification-endpoint admin@yourdomain.com

# Create CloudWatch alarms
aws cloudwatch put-metric-alarm \
  --alarm-name "VegaWebHighErrorRate" \
  --alarm-description "Alert when web service error rate is high" \
  --metric-name "5xxStatusResponses" \
  --namespace "AWS/AppRunner" \
  --statistic Sum \
  --period 300 \
  --threshold 10 \
  --comparison-operator GreaterThanThreshold \
  --evaluation-periods 2 \
  --alarm-actions $SNS_TOPIC_ARN \
  --dimensions Name=ServiceName,Value=vega-web

aws cloudwatch put-metric-alarm \
  --alarm-name "VegaAPIHighResponseTime" \
  --alarm-description "Alert when API response time is high" \
  --metric-name "ResponseTime" \
  --namespace "AWS/AppRunner" \
  --statistic Average \
  --period 300 \
  --threshold 5000 \
  --comparison-operator GreaterThanThreshold \
  --evaluation-periods 3 \
  --alarm-actions $SNS_TOPIC_ARN \
  --dimensions Name=ServiceName,Value=vega-api

aws cloudwatch put-metric-alarm \
  --alarm-name "VegaDatabaseHighCPU" \
  --alarm-description "Alert when database CPU is high" \
  --metric-name "CPUUtilization" \
  --namespace "AWS/RDS" \
  --statistic Average \
  --period 300 \
  --threshold 80 \
  --comparison-operator GreaterThanThreshold \
  --evaluation-periods 3 \
  --alarm-actions $SNS_TOPIC_ARN \
  --dimensions Name=DBInstanceIdentifier,Value=vega-postgres
```

### Log Aggregation

```bash
# Create CloudWatch Log Groups
aws logs create-log-group --log-group-name /aws/apprunner/vega-web/application
aws logs create-log-group --log-group-name /aws/apprunner/vega-api/application

# Set retention policy (90 days)
aws logs put-retention-policy \
  --log-group-name /aws/apprunner/vega-web/application \
  --retention-in-days 90

aws logs put-retention-policy \
  --log-group-name /aws/apprunner/vega-api/application \
  --retention-in-days 90
```

---

## Cost Optimization

### Reserved Capacity

```bash
# Consider Reserved Instances for RDS if predictable workload
aws rds describe-reserved-db-instances-offerings \
  --db-instance-class db.t3.medium \
  --duration 31536000 \  # 1 year
  --offering-type "All Upfront" \
  --query 'ReservedDBInstancesOfferings[0].ReservedDBInstancesOfferingId'
```

### Scaling Policies

```bash
# Create target tracking scaling policy for API
aws apprunner put-auto-scaling-configuration \
  --auto-scaling-configuration-name vega-api-cost-optimized \
  --max-concurrency 50 \
  --max-size 5 \
  --min-size 0  # Scale to zero during low traffic
```

### S3 Storage Classes

```bash
# Configure intelligent tiering for S3
aws s3api put-bucket-intelligent-tiering-configuration \
  --bucket $REQUEST_RESPONSE_BUCKET \
  --id EntireBucket \
  --intelligent-tiering-configuration '{
    "Id": "EntireBucket",
    "Status": "Enabled",
    "Filter": {},
    "OptionalFields": ["BucketKeyStatus"]
  }'
```

---

## Troubleshooting

### Common Issues and Solutions

**Issue 1: App Runner Service Fails to Start**
```bash
# Check service logs
aws logs filter-log-events \
  --log-group-name /aws/apprunner/vega-api/application \
  --start-time $(date -d '1 hour ago' +%s)000

# Common causes:
# - Environment variables not set correctly
# - Database connection issues
# - Port configuration mismatch
```

**Issue 2: Database Connection Timeouts**
```bash
# Check security group rules
aws ec2 describe-security-groups --group-ids $RDS_SG_ID

# Verify VPC connector configuration
aws apprunner describe-vpc-connector --vpc-connector-arn $VPC_CONNECTOR_ARN

# Test connectivity from App Runner (add to your application):
# const { Pool } = require('pg')
# const pool = new Pool({ connectionString: process.env.DATABASE_URL })
# pool.query('SELECT NOW()', (err, res) => console.log(err || res))
```

**Issue 3: High Memory Usage**
```bash
# Update instance configuration
aws apprunner update-service \
  --service-arn $SERVICE_ARN \
  --instance-configuration '{
    "Cpu": "2048",
    "Memory": "4096"
  }'
```

**Issue 4: ClickHouse Connection Issues**
```bash
# For ClickHouse Cloud, check IP allowlist
# For self-hosted, verify security group rules
aws ec2 authorize-security-group-ingress \
  --group-id $CLICKHOUSE_SG_ID \
  --protocol tcp \
  --port 8123 \
  --source-group $APPRUNNER_SG_ID
```

### Debugging Commands

```bash
# View App Runner service status
aws apprunner describe-service --service-arn $SERVICE_ARN

# Check recent deployments
aws apprunner list-operations --service-arn $SERVICE_ARN

# View logs in real-time
aws logs tail /aws/apprunner/vega-api/application --follow

# Check RDS performance
aws rds describe-db-instances --db-instance-identifier vega-postgres

# Monitor ElastiCache
aws elasticache describe-replication-groups --replication-group-id vega-redis
```

---

## Security Considerations

### Network Security

```bash
# Restrict RDS access to App Runner only
aws ec2 revoke-security-group-ingress \
  --group-id $RDS_SG_ID \
  --protocol tcp \
  --port 5432 \
  --cidr 0.0.0.0/0  # Remove if accidentally added

# Enable VPC Flow Logs
aws ec2 create-flow-logs \
  --resource-type VPC \
  --resource-ids $VPC_ID \
  --traffic-type ALL \
  --log-destination-type cloud-watch-logs \
  --log-group-name VegaVPCFlowLogs \
  --deliver-logs-permission-arn arn:aws:iam::$AWS_ACCOUNT_ID:role/flowlogsRole
```

### Application Security

```bash
# Enable App Runner encryption
aws apprunner update-service \
  --service-arn $SERVICE_ARN \
  --encryption-configuration '{
    "KmsKey": "alias/aws/apprunner"
  }'

# Configure SES DKIM
aws ses put-identity-dkim-attributes \
  --identity yourdomain.com \
  --dkim-enabled
```

### Secrets Management

Consider using AWS Systems Manager Parameter Store for sensitive configuration:

```bash
# Store database password
aws ssm put-parameter \
  --name "/vega/production/database-password" \
  --value "YourSecurePassword123!" \
  --type "SecureString" \
  --description "Vega database password"

# Store Better Auth secret
aws ssm put-parameter \
  --name "/vega/production/better-auth-secret" \
  --value "$(openssl rand -hex 32)" \
  --type "SecureString" \
  --description "Vega Better Auth secret"

# Update App Runner to use parameter store
# (Modify your Dockerfile to fetch secrets at runtime)
```

### Data Protection

```bash
# Enable S3 bucket encryption
aws s3api put-bucket-encryption \
  --bucket $REQUEST_RESPONSE_BUCKET \
  --server-side-encryption-configuration '{
    "Rules": [
      {
        "ApplyServerSideEncryptionByDefault": {
          "SSEAlgorithm": "AES256"
        }
      }
    ]
  }'

# Enable RDS encryption (already configured during creation)
# Enable ElastiCache encryption (already configured during creation)
```

---

## Deployment Automation

### CI/CD Pipeline with GitHub Actions

Create `.github/workflows/deploy.yml`:

```yaml
name: Deploy to AWS App Runner

on:
  push:
    branches: [main]

env:
  AWS_REGION: us-east-1
  ECR_REGISTRY: ${{ secrets.AWS_ACCOUNT_ID }}.dkr.ecr.us-east-1.amazonaws.com

jobs:
  deploy:
    runs-on: ubuntu-latest
    
    steps:
    - uses: actions/checkout@v3
    
    - name: Configure AWS credentials
      uses: aws-actions/configure-aws-credentials@v2
      with:
        aws-access-key-id: ${{ secrets.AWS_ACCESS_KEY_ID }}
        aws-secret-access-key: ${{ secrets.AWS_SECRET_ACCESS_KEY }}
        aws-region: ${{ env.AWS_REGION }}
    
    - name: Login to Amazon ECR
      uses: aws-actions/amazon-ecr-login@v1
    
    - name: Build and push API image
      run: |
        docker build -f docker/Dockerfile.api.production -t $ECR_REGISTRY/vega-api:latest .
        docker push $ECR_REGISTRY/vega-api:latest
    
    - name: Build and push Web image
      run: |
        docker build -f docker/Dockerfile.web.production -t $ECR_REGISTRY/vega-web:latest .
        docker push $ECR_REGISTRY/vega-web:latest
    
    - name: Deploy to App Runner
      run: |
        aws apprunner start-deployment --service-arn ${{ secrets.API_SERVICE_ARN }}
        aws apprunner start-deployment --service-arn ${{ secrets.WEB_SERVICE_ARN }}
```

### Infrastructure as Code with Terraform

Create `terraform/main.tf`:

```hcl
provider "aws" {
  region = "us-east-1"
}

# VPC and Networking
resource "aws_vpc" "vega_vpc" {
  cidr_block           = "10.0.0.0/16"
  enable_dns_hostnames = true
  enable_dns_support   = true
  
  tags = {
    Name = "vega-vpc"
  }
}

# RDS Instance
resource "aws_db_instance" "vega_postgres" {
  identifier           = "vega-postgres"
  engine              = "postgres"
  engine_version      = "15.8"
  instance_class      = "db.t3.medium"
  allocated_storage   = 100
  storage_encrypted   = true
  
  db_name  = "vega_production"
  username = "postgres"
  password = var.db_password
  
  vpc_security_group_ids = [aws_security_group.rds.id]
  db_subnet_group_name   = aws_db_subnet_group.vega.name
  
  backup_retention_period = 7
  multi_az               = true
  
  skip_final_snapshot = false
  final_snapshot_identifier = "vega-postgres-final-snapshot"
  
  tags = {
    Name = "vega-postgres"
  }
}

# App Runner Service
resource "aws_apprunner_service" "vega_api" {
  service_name = "vega-api"
  
  source_configuration {
    image_repository {
      image_identifier      = "${aws_ecr_repository.vega_api.repository_url}:latest"
      image_repository_type = "ECR"
      
      image_configuration {
        port = "8585"
        runtime_environment_variables = {
          NODE_ENV     = "production"
          PORT         = "8585"
          DATABASE_URL = "postgresql://postgres:${var.db_password}@${aws_db_instance.vega_postgres.endpoint}:5432/vega_production"
        }
      }
    }
    
    auto_deployments_enabled = false
  }
  
  instance_configuration {
    cpu    = "1024"
    memory = "2048"
    instance_role_arn = aws_iam_role.apprunner_instance_role.arn
  }
  
  tags = {
    Name = "vega-api"
  }
}

# Variables
variable "db_password" {
  description = "Database password"
  type        = string
  sensitive   = true
}
```

---

## Final Deployment Checklist

### Pre-Deployment
- [ ] All AWS services provisioned correctly
- [ ] Security groups configured properly
- [ ] Database schema migrated
- [ ] Environment variables set
- [ ] Docker images built and pushed to ECR
- [ ] Domain names configured (if using custom domains)

### Deployment
- [ ] App Runner services created
- [ ] VPC connector configured
- [ ] Health checks passing
- [ ] SSL certificates valid
- [ ] CloudFront distribution configured (if using)

### Post-Deployment
- [ ] Smoke tests passing
- [ ] User signup/signin working
- [ ] Database connections working
- [ ] Email sending working
- [ ] File uploads to S3 working
- [ ] Monitoring and alerts configured
- [ ] Backup strategy implemented

### Performance Testing
- [ ] Load testing performed
- [ ] Auto-scaling tested
- [ ] Error handling verified
- [ ] Logging working properly

---

This comprehensive guide should get your Vega/Helicone application running on AWS App Runner with production-grade infrastructure. The total setup time is approximately 2-4 hours depending on experience level, with most time spent waiting for AWS resources to provision.

Key benefits of this architecture:
- **Scalable**: Automatically scales based on demand
- **Resilient**: Multi-AZ deployments for high availability  
- **Secure**: VPC isolation and encryption at rest/transit
- **Cost-effective**: Pay-per-use pricing model
- **Maintainable**: Managed services reduce operational overhead

For additional support, consider engaging AWS Professional Services or a certified AWS partner for complex enterprise requirements.