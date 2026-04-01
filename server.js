'use strict';

const express = require('express');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = 3000;
const BASE = '/gbp';
const SESSIONS_DIR = path.join(__dirname, 'sessions');

if (!fs.existsSync(SESSIONS_DIR)) fs.mkdirSync(SESSIONS_DIR);

app.use(express.json());
app.use(BASE, express.static(path.join(__dirname, 'public')));

// --- Session helpers ---
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function generateCode() {
  let code = '';
  for (let i = 0; i < 6; i++) code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  return code;
}

function sessionFile(code) {
  return path.join(SESSIONS_DIR, code + '.json');
}

function sessionExists(code) {
  if (!/^[A-Z0-9]{6}$/.test(code)) return false;
  return fs.existsSync(sessionFile(code));
}

function loadSession(code) {
  return JSON.parse(fs.readFileSync(sessionFile(code), 'utf8'));
}

function saveSession(code, data) {
  data.lastActivity = new Date().toISOString();
  fs.writeFileSync(sessionFile(code), JSON.stringify(data, null, 2));
}

function requireSession(req, res, next) {
  const code = req.params.code.toUpperCase();
  if (!sessionExists(code)) return res.status(404).json({ error: 'Session introuvable' });
  req.sessionCode = code;
  next();
}

// --- Session management ---

app.post(BASE + '/api/sessions', (req, res) => {
  let code;
  do { code = generateCode(); } while (sessionExists(code));
  const now = new Date().toISOString();
  const data = { transactions: [], budgets: [], createdAt: now, lastActivity: now };
  fs.writeFileSync(sessionFile(code), JSON.stringify(data, null, 2));
  res.json({ code });
});

app.get(BASE + '/api/sessions/:code', (req, res) => {
  const code = req.params.code.toUpperCase();
  if (!sessionExists(code)) return res.status(404).json({ error: 'Session introuvable' });
  res.json({ ok: true, code });
});

app.put(BASE + '/api/sessions/:code/rename', requireSession, (req, res) => {
  const { newCode } = req.body;
  if (!newCode || typeof newCode !== 'string')
    return res.status(400).json({ error: 'Nouveau code invalide' });
  const upper = newCode.trim().toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(upper))
    return res.status(400).json({ error: 'Le code doit contenir exactement 6 caractères alphanumériques' });
  if (upper === req.sessionCode)
    return res.json({ ok: true, code: upper });
  if (sessionExists(upper))
    return res.status(409).json({ error: 'Ce code est déjà utilisé' });
  const data = loadSession(req.sessionCode);
  fs.renameSync(sessionFile(req.sessionCode), sessionFile(upper));
  saveSession(upper, data);
  res.json({ ok: true, code: upper });
});

app.get(BASE + '/api/admin/sessions', (req, res) => {
  const files = fs.readdirSync(SESSIONS_DIR).filter(f => f.endsWith('.json'));
  const sessions = files.map(f => {
    const code = f.replace('.json', '');
    try {
      const data = JSON.parse(fs.readFileSync(path.join(SESSIONS_DIR, f), 'utf8'));
      return {
        code,
        transactions: data.transactions.length,
        budgets: data.budgets.length,
        createdAt: data.createdAt || null,
        lastActivity: data.lastActivity || null,
      };
    } catch {
      return { code, transactions: 0, budgets: 0, createdAt: null, lastActivity: null };
    }
  }).sort((a, b) => (b.lastActivity || '').localeCompare(a.lastActivity || ''));
  res.json(sessions);
});

// --- Stats ---
app.get(BASE + '/api/sessions/:code/stats', requireSession, (req, res) => {
  const data = loadSession(req.sessionCode);
  const revenus  = data.transactions.filter(t => t.type === 'revenu').reduce((s, t) => s + t.montant, 0);
  const depenses = data.transactions.filter(t => t.type === 'depense').reduce((s, t) => s + t.montant, 0);
  const solde = revenus - depenses;

  const budgetsSuivi = data.budgets.map(b => {
    const depenseCat = data.transactions
      .filter(t => t.type === 'depense' && t.categorie === b.categorie)
      .reduce((s, t) => s + t.montant, 0);
    return { ...b, depense: depenseCat, pct: b.limite > 0 ? (depenseCat / b.limite) * 100 : 0 };
  });

  res.json({ revenus, depenses, solde, budgets: budgetsSuivi });
});

// --- Custom categories ---
app.get(BASE + '/api/sessions/:code/categories', requireSession, (req, res) => {
  const data = loadSession(req.sessionCode);
  res.json(data.categories || { depense: [], revenu: [] });
});

app.post(BASE + '/api/sessions/:code/categories', requireSession, (req, res) => {
  const { type, name } = req.body;
  if (!['depense', 'revenu'].includes(type))
    return res.status(400).json({ error: 'Type invalide' });
  if (!name || typeof name !== 'string' || !name.trim())
    return res.status(400).json({ error: 'Nom invalide' });
  const trimmed = name.trim();
  const data = loadSession(req.sessionCode);
  if (!data.categories) data.categories = { depense: [], revenu: [] };
  if (data.categories[type].includes(trimmed))
    return res.status(400).json({ error: 'Catégorie déjà existante' });
  data.categories[type].push(trimmed);
  saveSession(req.sessionCode, data);
  res.json({ ok: true, name: trimmed });
});

app.delete(BASE + '/api/sessions/:code/categories/:type/:name', requireSession, (req, res) => {
  const { type, name } = req.params;
  if (!['depense', 'revenu'].includes(type))
    return res.status(400).json({ error: 'Type invalide' });
  const data = loadSession(req.sessionCode);
  if (!data.categories) return res.json({ ok: true });
  data.categories[type] = data.categories[type].filter(n => n !== name);
  saveSession(req.sessionCode, data);
  res.json({ ok: true });
});

// --- Transactions ---
app.get(BASE + '/api/sessions/:code/transactions', requireSession, (req, res) => {
  const data = loadSession(req.sessionCode);
  const sorted = [...data.transactions].sort((a, b) => b.date.localeCompare(a.date));
  res.json(sorted);
});

app.post(BASE + '/api/sessions/:code/transactions', requireSession, (req, res) => {
  const { type, description, montant, categorie, date } = req.body;
  if (!type || !description || !montant || !categorie || !date)
    return res.status(400).json({ error: 'Champs manquants' });
  if (!['revenu', 'depense'].includes(type))
    return res.status(400).json({ error: 'Type invalide' });
  if (typeof montant !== 'number' || montant <= 0)
    return res.status(400).json({ error: 'Montant invalide' });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date))
    return res.status(400).json({ error: 'Date invalide' });

  const data = loadSession(req.sessionCode);
  const t = { id: Date.now(), type, description: description.trim(), montant, categorie, date };
  data.transactions.push(t);
  saveSession(req.sessionCode, data);
  res.status(201).json(t);
});

app.delete(BASE + '/api/sessions/:code/transactions/:id', requireSession, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const data = loadSession(req.sessionCode);
  const before = data.transactions.length;
  data.transactions = data.transactions.filter(t => t.id !== id);
  if (data.transactions.length === before) return res.status(404).json({ error: 'Introuvable' });
  saveSession(req.sessionCode, data);
  res.json({ ok: true });
});

// --- Budgets ---
app.get(BASE + '/api/sessions/:code/budgets', requireSession, (req, res) => {
  res.json(loadSession(req.sessionCode).budgets);
});

app.put(BASE + '/api/sessions/:code/budgets', requireSession, (req, res) => {
  const { categorie, limite } = req.body;
  if (!categorie || typeof limite !== 'number' || limite <= 0)
    return res.status(400).json({ error: 'Données invalides' });
  const data = loadSession(req.sessionCode);
  const idx = data.budgets.findIndex(b => b.categorie === categorie);
  if (idx >= 0) data.budgets[idx].limite = limite;
  else data.budgets.push({ categorie, limite });
  saveSession(req.sessionCode, data);
  res.json({ ok: true });
});

app.delete(BASE + '/api/sessions/:code/budgets/:categorie', requireSession, (req, res) => {
  const data = loadSession(req.sessionCode);
  data.budgets = data.budgets.filter(b => b.categorie !== req.params.categorie);
  saveSession(req.sessionCode, data);
  res.json({ ok: true });
});

// --- Rapport ---
app.get(BASE + '/api/sessions/:code/rapport', requireSession, (req, res) => {
  const data = loadSession(req.sessionCode);
  const totaux = {};
  for (const t of data.transactions.filter(t => t.type === 'depense')) {
    totaux[t.categorie] = (totaux[t.categorie] || 0) + t.montant;
  }
  const total = Object.values(totaux).reduce((s, v) => s + v, 0);
  const items = Object.entries(totaux)
    .sort((a, b) => b[1] - a[1])
    .map(([cat, montant]) => ({ categorie: cat, montant, pct: total > 0 ? (montant / total) * 100 : 0 }));
  res.json({ items, total });
});

// Fallback: serve index.html for any non-API route under /gbp (client-side routing)
app.get(BASE + '/{*path}', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

const http = require('http');
const server = http.createServer(app);
server.listen(PORT, '127.0.0.1', () => {
  console.log(`GBP server running on port ${PORT}`);
});
server.on('error', err => {
  console.error('Server error:', err.message);
  process.exit(1);
});
