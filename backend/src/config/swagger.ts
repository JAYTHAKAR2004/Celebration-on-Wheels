import swaggerJsdoc from 'swagger-jsdoc';

export const swaggerSpec = swaggerJsdoc({
  definition: {
    openapi: '3.0.3',
    info: {
      title: 'Celebration on Wheels (પ્રસંગ) API',
      version: '1.0.0',
      description:
        'Production backend API for doorstep car decoration bookings, pricing engine, Razorpay/UPI payments, real-time notifications, availability slots, and admin management.',
    },
    servers: [
      {
        url: '/api/v1',
        description: 'API v1',
      },
    ],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
        },
      },
      schemas: {
        AvailabilitySlot: {
          type: 'object',
          required: [
            'date',
            'startTime',
            'endTime',
            'maxBookings',
            'currentBookings',
            'remainingCapacity',
            'isActive',
            'isBlackout',
            'isAvailable',
          ],
          properties: {
            id: {
              type: 'string',
              description: 'Database slot ID when persisted; omitted for default unpersisted operating slots.',
              example: 'cm1slot000000000000000001',
            },
            date: { type: 'string', format: 'date', example: '2026-12-20' },
            startTime: { type: 'string', example: '09:00' },
            endTime: { type: 'string', example: '12:00' },
            maxBookings: { type: 'integer', example: 3 },
            currentBookings: { type: 'integer', example: 0 },
            remainingCapacity: { type: 'integer', example: 3 },
            isActive: { type: 'boolean', example: true },
            isBlackout: { type: 'boolean', example: false },
            blackoutReason: { type: 'string', nullable: true, example: null },
            isAvailable: { type: 'boolean', example: true },
          },
        },
        ErrorResponse: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: false },
            error: {
              type: 'object',
              properties: {
                code: { type: 'string', example: 'VALIDATION_ERROR' },
                message: { type: 'string' },
                details: { type: 'object' },
              },
            },
          },
        },
      },
    },
    paths: {
      '/health': {
        get: {
          tags: ['System'],
          summary: 'Health check',
          responses: {
            200: { description: 'Service and database status' },
          },
        },
      },
      '/auth/signup': {
        post: {
          tags: ['Auth'],
          summary: 'Register a new customer account',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['fullName', 'email', 'phone', 'password', 'confirmPassword'],
                  properties: {
                    fullName: { type: 'string' },
                    email: { type: 'string', format: 'email' },
                    phone: { type: 'string', example: '9876543210' },
                    password: { type: 'string', minLength: 8 },
                    confirmPassword: { type: 'string' },
                  },
                },
              },
            },
          },
          responses: {
            201: { description: 'User registered' },
            400: { description: 'Validation error' },
            409: { description: 'Email or phone already exists' },
          },
        },
      },
      '/auth/login': {
        post: {
          tags: ['Auth'],
          summary: 'Login with email or phone and password',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['identifier', 'password'],
                  properties: {
                    identifier: { type: 'string' },
                    password: { type: 'string' },
                  },
                },
              },
            },
          },
          responses: {
            200: { description: 'Authenticated with access token and HttpOnly refresh cookie' },
            401: { description: 'Invalid credentials' },
          },
        },
      },
      '/auth/refresh': {
        post: {
          tags: ['Auth'],
          summary: 'Rotate refresh token and issue a new access token',
          responses: { 200: { description: 'Tokens rotated' }, 401: { description: 'Invalid refresh token' } },
        },
      },
      '/auth/logout': {
        post: {
          tags: ['Auth'],
          summary: 'Revoke refresh token and clear cookie',
          responses: { 200: { description: 'Logged out' } },
        },
      },
      '/packages': {
        get: {
          tags: ['Packages'],
          summary: 'Get active decoration packages, prices, and extra services',
          responses: { 200: { description: 'Catalog returned' } },
        },
      },
      '/bookings/quote': {
        post: {
          tags: ['Bookings'],
          summary: 'Calculate authoritative server-side pricing quote',
          responses: { 200: { description: 'Pricing breakdown' } },
        },
      },
      '/bookings': {
        get: {
          tags: ['Bookings'],
          security: [{ bearerAuth: [] }],
          summary: 'List authenticated customer bookings',
          responses: { 200: { description: 'Paginated bookings' }, 401: { description: 'Unauthorized' } },
        },
        post: {
          tags: ['Bookings'],
          security: [{ bearerAuth: [] }],
          summary: 'Create a new booking with atomic availability check & server pricing',
          responses: { 201: { description: 'Booking created' }, 409: { description: 'Slot full or unavailable' } },
        },
      },
      '/payments/orders': {
        post: {
          tags: ['Payments'],
          security: [{ bearerAuth: [] }],
          summary: 'Create a Razorpay order or UPI advance payment record',
          responses: { 201: { description: 'Payment order created' } },
        },
      },
      '/payments/verify': {
        post: {
          tags: ['Payments'],
          security: [{ bearerAuth: [] }],
          summary: 'Verify Razorpay signature or submit manual UPI UTR for staff review',
          responses: { 200: { description: 'Verification processed' } },
        },
      },
      '/notifications': {
        get: {
          tags: ['Notifications'],
          security: [{ bearerAuth: [] }],
          summary: 'List authenticated user notifications and unread count',
          responses: { 200: { description: 'Notifications list' } },
        },
      },
      '/availability': {
        get: {
          tags: ['Availability'],
          summary: 'Check available time slots for a date',
          description:
            'Returns all operating time slots and remaining booking capacity for the specified date (`YYYY-MM-DD`).',
          parameters: [
            {
              name: 'date',
              in: 'query',
              required: true,
              description: 'Target booking date in YYYY-MM-DD format.',
              example: '2026-12-20',
              schema: {
                type: 'string',
                format: 'date',
                pattern: '^\\d{4}-\\d{2}-\\d{2}$',
                example: '2026-12-20',
              },
            },
          ],
          responses: {
            200: {
              description: 'Available time slots for the requested date',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    required: ['success', 'data'],
                    properties: {
                      success: { type: 'boolean', example: true },
                      data: {
                        type: 'object',
                        required: ['date', 'slots'],
                        properties: {
                          date: {
                            type: 'string',
                            format: 'date',
                            example: '2026-12-20',
                          },
                          slots: {
                            type: 'array',
                            items: {
                              $ref: '#/components/schemas/AvailabilitySlot',
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
            400: {
              description: 'Validation error when `date` is missing or not in YYYY-MM-DD format',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/ErrorResponse' },
                  examples: {
                    missingDate: {
                      summary: 'Missing required date query parameter',
                      value: {
                        success: false,
                        error: {
                          code: 'VALIDATION_ERROR',
                          message: 'Validation failed',
                          details: {
                            'query.date': ['Required'],
                          },
                        },
                      },
                    },
                    invalidDateFormat: {
                      summary: 'Invalid date format',
                      value: {
                        success: false,
                        error: {
                          code: 'VALIDATION_ERROR',
                          message: 'Validation failed',
                          details: {
                            'query.date': ['Date must be in YYYY-MM-DD format'],
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
            429: {
              description: 'Too many requests (rate limit exceeded)',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/ErrorResponse' },
                },
              },
            },
            500: {
              description: 'Internal server error',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/ErrorResponse' },
                },
              },
            },
          },
        },
      },
      '/reviews': {
        get: {
          tags: ['Reviews'],
          summary: 'List public verified customer reviews',
          responses: { 200: { description: 'Public reviews' } },
        },
        post: {
          tags: ['Reviews'],
          security: [{ bearerAuth: [] }],
          summary: 'Submit review for a completed booking',
          responses: { 201: { description: 'Review submitted' } },
        },
      },
      '/admin/dashboard': {
        get: {
          tags: ['Admin'],
          security: [{ bearerAuth: [] }],
          summary: 'Get admin KPI metrics (ADMIN role required)',
          responses: { 200: { description: 'Dashboard stats' }, 403: { description: 'Forbidden' } },
        },
      },
    },
  },
  apis: [],
});
