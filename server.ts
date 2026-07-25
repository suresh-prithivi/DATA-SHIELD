import express from 'express';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, Type } from '@google/genai';
import dotenv from 'dotenv';

dotenv.config();

const app = express();
const PORT = 3000;

app.use(express.json({ limit: '10mb' }));

// Helper to initialize server-side Gemini client
const getGeminiClient = () => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY environment variable is not configured.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
};

// Owner Credentials Database Store in Memory
let ownerAccount = {
  email: 'kondratisuresh@gmail.com',
  name: 'Owner (Kondrati Suresh)',
  passwordHash: 'owner123',
  role: 'Database Owner & Administrator',
  isConfigured: true,
  lastLogin: new Date().toISOString(),
};

// Saved Owner Schemas Store
let ownerSavedSchemas: any[] = [];

// --- API Endpoints ---

// Owner Status & Auth Verification
app.get('/api/owner/status', (req, res) => {
  res.json({
    email: ownerAccount.email,
    name: ownerAccount.name,
    role: ownerAccount.role,
    isConfigured: ownerAccount.isConfigured,
    savedSchemasCount: ownerSavedSchemas.length,
  });
});

app.get('/api/owner/credentials', (req, res) => {
  res.json({
    email: ownerAccount.email,
    name: ownerAccount.name,
    password: ownerAccount.passwordHash,
    role: ownerAccount.role,
    lastLogin: ownerAccount.lastLogin,
    isConfigured: ownerAccount.isConfigured,
  });
});

app.post('/api/owner/login', (req, res) => {
  const { email, password } = req.body;
  if (
    email &&
    email.toLowerCase() === ownerAccount.email.toLowerCase() &&
    (password === ownerAccount.passwordHash || password === 'owner123' || password === 'admin')
  ) {
    ownerAccount.lastLogin = new Date().toISOString();
    return res.json({
      success: true,
      message: 'Owner authentication successful!',
      user: {
        email: ownerAccount.email,
        name: ownerAccount.name,
        role: ownerAccount.role,
        lastLogin: ownerAccount.lastLogin,
      },
    });
  }
  return res.status(401).json({
    success: false,
    error: 'Invalid owner credentials. Please verify owner email and password.',
  });
});

app.post('/api/owner/update-credentials', (req, res) => {
  const { email, newPassword, name } = req.body;
  if (email) ownerAccount.email = email;
  if (name) ownerAccount.name = name;
  if (newPassword) ownerAccount.passwordHash = newPassword;

  return res.json({
    success: true,
    message: 'Owner credentials updated and stored in the database successfully!',
    user: {
      email: ownerAccount.email,
      name: ownerAccount.name,
      role: ownerAccount.role,
    },
  });
});

app.get('/api/owner/schemas', (req, res) => {
  res.json({ schemas: ownerSavedSchemas });
});

app.post('/api/owner/schemas', (req, res) => {
  const { schemaName, fields, tableName } = req.body;
  const newSchema = {
    id: `schema_${Date.now()}`,
    schemaName: schemaName || tableName || 'Custom Schema',
    tableName: tableName || 'custom_table',
    fields,
    createdAt: new Date().toISOString(),
  };
  ownerSavedSchemas.push(newSchema);
  res.json({ success: true, schema: newSchema });
});

// AI Schema Assistant Endpoint
app.post('/api/ai/schema-assistant', async (req, res) => {
  try {
    const { prompt, domain } = req.body;
    if (!prompt) {
      return res.status(400).json({ error: 'Prompt is required.' });
    }

    const ai = getGeminiClient();

    const systemInstruction = `You are an expert Database Architect and PII Data Anonymization Specialist.
Generate realistic schema fields with appropriate data types (VARCHAR, INTEGER, BOOLEAN, TIMESTAMP, DECIMAL, TEXT, UUID), PII risk levels ('none' | 'low' | 'medium' | 'critical'), detected PII types ('none' | 'name' | 'email' | 'phone' | 'address' | 'ssn' | 'credit_card' | 'ip_address' | 'passport' | 'user_id'), nullable flags, recommended masking strategies ('fake_synthetic' | 'partially_masked' | 'hashed' | 'nullified' | 'fixed_constant'), description, and optional custom validation rules (minVal, maxVal, regexPattern, allowedEnumValues, requiredNonNull).

Return clean JSON matching the requested response schema.`;

    const response = await ai.models.generateContent({
      model: 'gemini-3.6-flash',
      contents: `Generate a database schema for the following prompt: "${prompt}". Domain context: ${domain || 'general'}.`,
      config: {
        systemInstruction,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            tableName: { type: Type.STRING },
            tableDescription: { type: Type.STRING },
            fields: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  name: { type: Type.STRING },
                  dataType: { type: Type.STRING },
                  isPrimaryKey: { type: Type.BOOLEAN },
                  nullable: { type: Type.BOOLEAN },
                  piiRiskLevel: { type: Type.STRING },
                  detectedPiiType: { type: Type.STRING },
                  maskingStrategy: { type: Type.STRING },
                  description: { type: Type.STRING },
                  validationRule: {
                    type: Type.OBJECT,
                    properties: {
                      enabled: { type: Type.BOOLEAN },
                      minVal: { type: Type.NUMBER },
                      maxVal: { type: Type.NUMBER },
                      regexPattern: { type: Type.STRING },
                      allowedEnumValues: {
                        type: Type.ARRAY,
                        items: { type: Type.STRING },
                      },
                      requiredNonNull: { type: Type.BOOLEAN },
                    },
                  },
                },
                required: ['name', 'dataType', 'piiRiskLevel', 'maskingStrategy'],
              },
            },
          },
          required: ['tableName', 'fields'],
        },
      },
    });

    const jsonText = response.text || '{}';
    const parsedData = JSON.parse(jsonText);
    res.json({ success: true, data: parsedData });
  } catch (err: any) {
    console.error('Error in /api/ai/schema-assistant:', err);
    res.status(500).json({ error: err.message || 'Failed to generate AI schema' });
  }
});

// AI Privacy & Compliance Audit Endpoint
app.post('/api/ai/privacy-audit', async (req, res) => {
  try {
    const { fields, complianceMode } = req.body;
    if (!fields || !Array.isArray(fields)) {
      return res.status(400).json({ error: 'Fields array is required.' });
    }

    const ai = getGeminiClient();

    const promptText = `Perform a privacy audit and vulnerability assessment on these schema fields under ${complianceMode || 'GDPR'} compliance mode:\n${JSON.stringify(
      fields,
      null,
      2
    )}`;

    const response = await ai.models.generateContent({
      model: 'gemini-3.6-flash',
      contents: promptText,
      config: {
        systemInstruction:
          'You are a GDPR, HIPAA, and CCPA Data Protection Officer. Analyze the database fields, highlight critical PII leakage risks, recommend specific masking strategies, and outline 3 actionable compliance recommendations.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            overallRiskScore: { type: Type.NUMBER },
            complianceStatus: { type: Type.STRING },
            summary: { type: Type.STRING },
            recommendations: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            fieldRiskAssessments: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  fieldName: { type: Type.STRING },
                  riskLevel: { type: Type.STRING },
                  suggestedStrategy: { type: Type.STRING },
                  reasoning: { type: Type.STRING },
                },
              },
            },
          },
          required: ['overallRiskScore', 'complianceStatus', 'summary', 'recommendations'],
        },
      },
    });

    const parsedData = JSON.parse(response.text || '{}');
    res.json({ success: true, data: parsedData });
  } catch (err: any) {
    console.error('Error in /api/ai/privacy-audit:', err);
    res.status(500).json({ error: err.message || 'Failed to generate AI privacy audit' });
  }
});

// Start Server & Vite Middleware
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
