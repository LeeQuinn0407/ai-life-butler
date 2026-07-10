const express = require('express');
const cors = require('cors');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const OpenAI = require('openai');

const PORT = process.env.PORT || 9000;
const DEEPSEEK_API_KEY = process.env.DEEPSEEK_API_KEY || '';
const MONGODB_URI = process.env.MONGODB_URI || '';
const MEMORY_FILE = path.join(__dirname, 'memory.json');
const UPLOAD_DIR = path.join(__dirname, 'uploads');

if (!DEEPSEEK_API_KEY) {
  console.error('WARNING: no DeepSeek API Key set');
}

let Memory = null;
if (MONGODB_URI) {
  try {
    const mongoose = require('mongoose');
    const memorySchema = new mongoose.Schema({
      id: { type: String, unique: true, index: true },
      type: String,
      timestamp: Date,
      content: String,
      tags: [String],
      summary: String,
      hasImage: Boolean
    });
    Memory = mongoose.model('Memory', memorySchema);
    mongoose.connect(MONGODB_URI).then(() => {
      console.log('MongoDB connected - permanent memory enabled!');
    }).catch(err => {
      console.error('MongoDB failed:', err.message);
    });
  } catch (e) {
    console.log('MongoDB not available, using local file');
  }
}

const openai = new OpenAI({
  baseURL: 'https://api.deepseek.com',
  apiKey: DEEPSEEK_API_KEY,
});

function loadMemories() {
  try {
    if (fs.existsSync(MEMORY_FILE)) {
      return JSON.parse(fs.readFileSync(MEMORY_FILE, 'utf-8'));
    }
  } catch (e) {}
  return { entries: [], tags: {} };
}

function saveMemories(memories) {
  try {
    fs.writeFileSync(MEMORY_FILE, JSON.stringify(memories, null, 2), 'utf-8');
  } catch (e) {
    console.error('Save memory failed:', e.message);
  }
}

async function saveToCloud(entry) {
  if (!Memory) return;
  try { await new Memory(entry).save(); } catch (e) { if (e.code !== 11000) console.error('Cloud save failed:', e.message); }
}

function findRelevantMemories(text, maxCount) {
  if (maxCount === undefined) maxCount = 10;
  const memories = loadMemories();
  if (memories.entries.length === 0) return [];
  const keywords = text.split(/[\s,，。！？、；：""''（）()\[\]【】]+/).filter(function(w) { return w.length >= 2; });
  var scored = memories.entries.map(function(entry) {
    var score = 0;
    var searchText = (entry.content + ' ' + (entry.tags || []).join(' ') + ' ' + (entry.summary || '')).toLowerCase();
    for (var k = 0; k < keywords.length; k++) {
      if (searchText.includes(keywords[k].toLowerCase())) score += keywords[k].length * 2;
    }
    var age = Date.now() - new Date(entry.timestamp).getTime();
    var daysOld = age / (1000 * 60 * 60 * 24);
    score *= Math.max(0.1, 1 - daysOld * 0.02);
    return { entry: entry, score: score };
  });
  return scored.filter(function(s) { return s.score > 0; }).sort(function(a, b) { return b.score - a.score; }).slice(0, maxCount).map(function(s) { return s.entry; });
}

var upload = multer({
  dest: UPLOAD_DIR,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: function(req, file, cb) {
    if (file.mimetype.startsWith('image/')) cb(null, true);
    else cb(new Error('only images allowed'));
  }
});

function imageToBase64(filePath) {
  var data = fs.readFileSync(filePath);
  var ext = path.extname(filePath).toLowerCase().replace('.', '');
  var mime = ext === 'jpg' ? 'jpeg' : ext === 'jpeg' ? 'jpeg' : 'png';
  return { type: 'image_url', image_url: { url: 'data:image/' + mime + ';base64,' + data.toString('base64'), detail: 'low' } };
}

async function chatWithAI(userMessage, imagePath, relevantMemories) {
  var messages = [];
  messages.push({
    role: 'system',
    content: 'You are the user AI life butler with permanent memory.\n\nYour capabilities:\n1. Remember everything the user says\n2. Analyze purchase data, calculate averages, recommend brands\n3. Connect scattered ideas into complete plans\n4. Understand images (receipts, product photos)\n\nWhen something should be remembered, append to your reply:\n===MEMORY===\ntype: purchase|idea|note|preference\nsummary: one line summary\ntags: tag1, tag2, tag3\n===END==='
  });

  if (relevantMemories.length > 0) {
    var ctx = 'Related history:\n';
    for (var i = 0; i < relevantMemories.length; i++) {
      var m = relevantMemories[i];
      ctx += '[' + (i + 1) + '] ' + (m.timestamp ? m.timestamp.slice(0, 10) : '') + ' | ' + m.type + ' | ' + (m.summary || m.content.slice(0, 100)) + '\n';
    }
    messages.push({ role: 'system', content: ctx });
  }

  var userContent = [];
  if (userMessage) userContent.push({ type: 'text', text: userMessage });
  if (imagePath) userContent.push(imageToBase64(imagePath));
  messages.push({ role: 'user', content: userContent.length > 0 ? userContent : [{ type: 'text', text: '(image)' }] });

  var response = await openai.chat.completions.create({
    model: 'deepseek-chat',
    messages: messages,
    max_tokens: 4096,
  });
  return response.choices[0].message.content;
}

function parseMemoryTag(response) {
  var match = response.match(/===MEMORY===\n([\s\S]*?)\n===END===/);
  if (match) {
    var clean = response.replace(/===MEMORY===\n[\s\S]*?\n===END===/, '').trim();
    var meta = {};
    match[1].split('\n').forEach(function(line) {
      var idx = line.indexOf(': ');
      if (idx > 0) {
        meta[line.slice(0, idx).trim()] = line.slice(idx + 2).trim();
      }
    });
    return { cleanResponse: clean, memory: meta };
  }
  return { cleanResponse: response, memory: null };
}

function saveMemoryFromAI(userMsg, aiResponse, memoryMeta, imagePath) {
  if (!memoryMeta || !memoryMeta.type) return;
  var memories = loadMemories();
  var entry = {
    id: crypto.randomUUID(),
    type: memoryMeta.type || 'note',
    timestamp: new Date().toISOString(),
    content: 'User: ' + (userMsg || '(image)') + '\nAI: ' + aiResponse.slice(0, 200),
    tags: (memoryMeta.tags || '').split(/[,，、]/).map(function(t) { return t.trim(); }).filter(Boolean),
    summary: memoryMeta.summary || aiResponse.slice(0, 100),
    hasImage: !!imagePath
  };
  memories.entries.unshift(entry);
  entry.tags.forEach(function(tag) {
    if (!memories.tags[tag]) memories.tags[tag] = [];
    memories.tags[tag].push(entry.id);
  });
  if (memories.entries.length > 2000) {
    var removed = memories.entries.splice(2000);
    removed.forEach(function(r) {
      (r.tags || []).forEach(function(tag) {
        if (memories.tags[tag]) memories.tags[tag] = memories.tags[tag].filter(function(id) { return id !== r.id; });
      });
    });
  }
  saveMemories(memories);
  if (MONGODB_URI) saveToCloud(entry);
}

async function synthesizeIdeas() {
  var memories = loadMemories();
  var ideas = memories.entries.filter(function(e) { return e.type === 'idea' || e.type === 'note'; });
  if (ideas.length === 0) return 'No ideas recorded yet!';

  var text = '';
  ideas.slice(0, 30).forEach(function(m, i) {
    text += '[' + (i + 1) + '] ' + (m.timestamp ? m.timestamp.slice(0, 10) : '') + ': ' + (m.summary || m.content.slice(0, 150)) + '\n';
  });

  var response = await openai.chat.completions.create({
    model: 'deepseek-chat',
    messages: [
      { role: 'system', content: 'You are the user AI life butler. The user has scattered ideas. Please:\n1. Find themes that can be combined\n2. Give actionable suggestions\n3. Summarize what they are focusing on\nReply in Chinese.' },
      { role: 'user', content: 'My recent ideas:\n' + text }
    ],
    max_tokens: 4096,
  });
  return response.choices[0].message.content;
}

var app = express();
app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/health', function(req, res) {
  res.json({ status: 'ok', memories: loadMemories().entries.length, cloudDb: !!MONGODB_URI });
});

app.post('/api/chat', upload.single('image'), async function(req, res) {
  try {
    var message = req.body.message;
    var imageFile = req.file;
    
    if (message && (message.includes('串联灵感') || message.includes('整理想法') || message.includes('串联思路'))) {
      return res.json({ reply: await synthesizeIdeas() });
    }

    var relevantMemories = findRelevantMemories(message || 'image');
    var imagePath = imageFile ? imageFile.path : null;
    var response = await chatWithAI(message, imagePath, relevantMemories);
    var parsed = parseMemoryTag(response);
    if (parsed.memory) saveMemoryFromAI(message, parsed.cleanResponse, parsed.memory, imagePath);
    
    res.json({ reply: parsed.cleanResponse, memoryCount: loadMemories().entries.length });
  } catch (error) {
    console.error('Chat error:', error);
    res.status(500).json({ reply: 'Error: ' + (error.message || 'unknown'), error: true });
  }
});

app.get('/api/memories', function(req, res) {
  var memories = loadMemories();
  var entries = memories.entries;
  if (req.query.type) entries = entries.filter(function(e) { return e.type === req.query.type; });
  if (req.query.limit) entries = entries.slice(0, parseInt(req.query.limit));
  res.json({ entries: entries, tags: Object.keys(memories.tags) });
});

if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

app.get('/', function(req, res) {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, '0.0.0.0', function() {
  var count = loadMemories().entries.length;
  console.log('');
  console.log('=== AI Life Butler Started ===');
  console.log('Port: ' + PORT);
  console.log('Memories: ' + count);
  console.log('MongoDB: ' + (MONGODB_URI ? 'connected' : 'not configured'));
  console.log('');
});