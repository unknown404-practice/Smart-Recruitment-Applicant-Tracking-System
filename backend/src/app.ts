import express, { Request, Response, NextFunction, Application } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import dotenv from 'dotenv';
import { checkDatabaseConnection } from './config/database';

// Load environment variables
dotenv.config();

import authRoutes from './routes/authRoutes';
import adminRoutes from './routes/adminRoutes';
import jobRoutes from './routes/jobRoutes';
import candidateRoutes from './routes/candidateRoutes';
import resumeRoutes from './routes/resumeRoutes';
import applicationRoutes from './routes/applicationRoutes';
import interviewRoutes from './routes/interviewRoutes';
import offerRoutes from './routes/offerRoutes';
import notificationRoutes from './routes/notificationRoutes';
import onboardingRoutes from './routes/onboardingRoutes';
import activityRoutes from './routes/activityRoutes';
import analyticsRoutes from './routes/analyticsRoutes';
import { errorHandler } from './middleware/errorHandler';
import { generalRateLimiter, authRateLimiter, submissionRateLimiter } from './middleware/rateLimiter';

const app: Application = express();

// Trust first reverse proxy hop (Render, Vercel, Nginx) for accurate client IP & HTTPS proto
app.set('trust proxy', 1);

// Security Middleware (allow cross-origin resource loading for Vercel frontend -> Render backend)
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  })
);

// Multi-Origin CORS Configuration (BUG-07, Localhost/127.0.0.1 & Vercel/Render Support)
const defaultAllowedOrigins = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
];

function isOriginAllowed(origin: string): boolean {
  const normalizedOrigin = origin.replace(/\/+$/, '');
  const rawFrontendUrls = (process.env.FRONTEND_URL || '').split(',');
  const configuredOrigins = rawFrontendUrls
    .map((entry) => entry.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  const exactOrigins = new Set([...defaultAllowedOrigins]);
  const wildcardPatterns: RegExp[] = [];

  for (const entry of configuredOrigins) {
    if (entry.includes('*')) {
      const escaped = entry
        .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
        .replace(/\*/g, '[^./]+');
      wildcardPatterns.push(new RegExp(`^${escaped}$`));
    } else {
      exactOrigins.add(entry);
    }
  }

  if (exactOrigins.has(normalizedOrigin)) {
    return true;
  }

  return wildcardPatterns.some((pattern) => pattern.test(normalizedOrigin));
}

app.use(
  cors({
    origin: (origin, callback) => {
      // Allow server-to-server, curl, mobile, and same-origin requests (where origin is undefined)
      if (!origin) {
        return callback(null, true);
      }
      if (isOriginAllowed(origin)) {
        return callback(null, true);
      }
      const corsError: Error & { status?: number; statusCode?: number } = new Error(`Origin ${origin} not allowed by CORS`);
      corsError.status = 403;
      corsError.statusCode = 403;
      callback(corsError);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    exposedHeaders: ['Content-Disposition', 'Content-Length', 'ETag'],
  })
);

// Body Parsing Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Request Logging Middleware
app.use((req: Request, res: Response, next: NextFunction) => {
  const start = Date.now();
  const { method, originalUrl } = req;

  res.on('finish', () => {
    const duration = Date.now() - start;
    const { statusCode } = res;
    // Format: [timestamp] METHOD /url status duration
    const timestamp = new Date().toISOString();
    console.log(`[${timestamp}] ${method} ${originalUrl} ${statusCode} - ${duration}ms`);
  });

  next();
});

// Root route for simple verification
app.get('/', (_req: Request, res: Response) => {
  res.json({
    service: 'Smart Recruitment & Applicant Tracking System (ATS) API',
    status: 'Frontend and backend are working successfully',
    version: '0.1.0',
    documentation: '/api/health',
  });
});

// Dynamic Health check endpoint with database probe (BUG-05)
app.get('/api/health', async (_req: Request, res: Response) => {
  try {
    const dbStatus = await checkDatabaseConnection();
    const isHealthy = dbStatus.connected;

    res.status(isHealthy ? 200 : 503).json({
      success: isHealthy,
      message: isHealthy ? 'Smart ATS Backend is running' : 'Database connection degraded',
      status: isHealthy ? 'healthy' : 'degraded',
      ...(process.env.NODE_ENV !== 'production' && { latencyMs: dbStatus.latencyMs }),
    });
  } catch {
    res.status(503).json({
      success: false,
      message: 'Database health check failed',
      status: 'degraded',
    });
  }
});

// Rate Limiting Middlewares (SaaS Reliability & Brute-Force Defense)
app.use('/api', generalRateLimiter);
app.use('/api/auth', authRateLimiter);
app.use('/api/applications', submissionRateLimiter);
app.use('/api/resumes', submissionRateLimiter);

// Authentication and RBAC endpoints
app.use('/api/auth', authRoutes);
app.use('/api/admin', adminRoutes);

// Job Requisitions & Lifecycle endpoints
app.use('/api/jobs', jobRoutes);

// Candidate Profile & Resume Management endpoints
app.use('/api/candidates', candidateRoutes);

// Private Resume Streaming & Download endpoints
app.use('/api/resumes', resumeRoutes);

// Job Application Submission & Candidate History endpoints
app.use('/api/applications', applicationRoutes);

// Interview Scheduling & Conflict Check endpoints
app.use('/api/interviews', interviewRoutes);

// Offer Letter Generator & Issuance endpoints
app.use('/api/offers', offerRoutes);

// In-App & Email Notification endpoints (Floor 17)
app.use('/api/notifications', notificationRoutes);

// Candidate Offer Response & Onboarding Task Checklist endpoints (Floor 19)
app.use('/api/onboarding', onboardingRoutes);

// Unified System Activity Log & Audit Feed endpoints (Floor 20)
app.use('/api/activity', activityRoutes);

// Hiring Analytics Engine & Funnel Conversion KPIs (Floor 22)
app.use('/api/analytics', analyticsRoutes);

// 404 Not Found Handler
app.use((req: Request, res: Response) => {
  res.status(404).json({
    success: false,
    error: {
      message: `Cannot ${req.method} ${req.originalUrl}`,
      statusCode: 404,
    },
  });
});

// Global Error Handler with production sanitization (SEC-04)
app.use(errorHandler);

export default app;
