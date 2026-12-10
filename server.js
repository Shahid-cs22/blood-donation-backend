const express = require('express');
const dotenv = require('dotenv');
const cors = require('cors');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');
const mongoose = require('mongoose');

// Load environment variables
dotenv.config();

const connectDB = require('./src/config/db');
const errorHandler = require('./src/middleware/errorHandler');
const {
  verifyEmailConfiguration,
  isAnyEmailConfigured,
  getConfiguredTransports
} = require('./src/services/emailService');

// Route files
const authRoutes = require('./src/routes/authRoutes');
const donorRoutes = require('./src/routes/donorRoutes');
const donationRoutes = require('./src/routes/donationRoutes');
const bloodRequestRoutes = require('./src/routes/bloodRequestRoutes');
const campRoutes = require('./src/routes/campRoutes');
const contactRequestRoutes = require('./src/routes/contactRequestRoutes');
const notificationRoutes = require('./src/routes/notificationRoutes');
const adminRoutes = require('./src/routes/adminRoutes');
const contactRoutes = require('./src/routes/contactRoutes');

// Connect to Database
connectDB();

// Check Email API configuration (does not send a test email)
verifyEmailConfiguration();

const app = express();

// Trust reverse proxy headers (Render / Cloudflare) for rate limiting
app.set('trust proxy', 1);

// Security HTTP headers
app.use(helmet());

// CORS configuration
const configuredClientUrls = (process.env.CLIENT_URL || '')
  .split(',')
  .map(url => url.trim())
  .filter(Boolean);

const allowedOrigins = [
  'http://localhost:5173',
  'http://localhost:3000',
  'http://127.0.0.1:5173',
  'https://blood-donation-backend-yfb7.onrender.com',
  ...configuredClientUrls
];

app.use(
  cors({
    origin: (origin, callback) => {
      // Allow requests with no origin (e.g. mobile apps, curl, Postman)
      if (
        !origin ||
        allowedOrigins.includes(origin) ||
        origin.endsWith('.vercel.app') ||
        origin.endsWith('.onrender.com') ||
        origin.endsWith('.netlify.app')
      ) {
        callback(null, true);
      } else {
        callback(null, true);
      }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With']
  })
);

// Body parser
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Cookie parser
app.use(cookieParser());

// Dev logging
if (process.env.NODE_ENV === 'development') {
  app.use(morgan('dev'));
}

// Rate Limiting for Auth routes
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100, // Limit each IP to 100 requests per 15 minutes
  message: {
    success: false,
    message: 'Too many authentication attempts from this IP. Please try again after 15 minutes.'
  }
});
app.use('/api/auth', authLimiter);

// Health check endpoint
app.get('/api/health', (req, res) => {
  const readyState = mongoose.connection.readyState;
  const isDbConnected = readyState === 1;
  res.status(isDbConnected ? 200 : 503).json({
    status: isDbConnected ? 'healthy' : 'degraded',
    database: isDbConnected ? 'connected' : 'disconnected',
    dbReadyState: readyState,
    emailConfigured: isAnyEmailConfigured(),
    emailTransports: getConfiguredTransports(),
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    environment: process.env.NODE_ENV
  });
});

// Base API & Root welcome handler
const getApiRootInfo = (req, res) => {
  res.status(200).json({
    success: true,
    name: 'Blood Hero API',
    version: '1.0.0',
    status: 'online',
    message: 'Welcome to Blood Hero - Blood Donation Platform API',
    endpoints: {
      health: '/api/health',
      auth: '/api/auth',
      donors: '/api/donors',
      donations: '/api/donations',
      bloodRequests: '/api/blood-requests',
      camps: '/api/camps',
      contact: '/api/contact',
      notifications: '/api/notifications'
    },
    uptime: process.uptime(),
    timestamp: new Date().toISOString()
  });
};

app.get('/', getApiRootInfo);
app.get('/api', getApiRootInfo);

// Mount routes
app.use('/api/auth', authRoutes);
app.use('/api/donors', donorRoutes);
app.use('/api/donations', donationRoutes);
app.use('/api/blood-requests', bloodRequestRoutes);
app.use('/api/camps', campRoutes);
app.use('/api/contact-requests', contactRequestRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/contact', contactRoutes);

// 404 Handler for undefined routes
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: `API endpoint not found: ${req.method} ${req.originalUrl}`
  });
});

// Centralized error handling
app.use(errorHandler);

const PORT = process.env.PORT || 5000;

const server = app.listen(PORT, () => {
  console.log(`\n🚀 Blood Donation Server running in ${process.env.NODE_ENV || 'development'} mode on port ${PORT}`);
  console.log(`🌐 Base API URL: http://localhost:${PORT}/api\n`);
});

// Graceful port collision & error handling
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`\n❌ [PORT IN USE] Port ${PORT} is occupied by another process.`);
    console.error(`👉 Running "npm run clean:ports" will automatically free it.\n`);
    process.exit(1);
  } else {
    console.error('💥 Server error:', err);
    process.exit(1);
  }
});

// Handle unhandled promise rejections
process.on('unhandledRejection', (err) => {
  console.error(`💥 Unhandled Rejection: ${err.message}`);
});

module.exports = app;

