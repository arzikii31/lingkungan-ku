require('dotenv').config();
const express = require('express');
const multer = require('multer');
const cors = require('cors');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Multer — simpan di memory (tidak perlu disk)
const storage = multer.memoryStorage();
const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
  fileFilter: (req, file, cb) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
    if (allowed.includes(file.mimetype)) cb(null, true);
    else cb(new Error('Hanya file gambar yang diperbolehkan (JPG, PNG, WEBP)'));
  }
});

// ===== ROUTE: Analisis Foto Sampah =====
app.post('/api/analyze', upload.single('foto'), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'Tidak ada foto yang dikirim.' });
  }

  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey || apiKey === 'your_groq_api_key_here') {
    return res.status(500).json({ error: 'GROQ_API_KEY belum dikonfigurasi di file .env' });
  }

  // Konversi buffer ke base64
  const base64Image = req.file.buffer.toString('base64');
  const mediaType = req.file.mimetype;

  const prompt = `Kamu adalah asisten AI untuk platform lingkungan hidup Indonesia bernama LingkunganKu.
Tugasmu menganalisis foto yang dikirim pengguna dan menentukan apakah itu adalah foto sampah/limbah yang dibuang sembarangan.

Analisis foto ini dan kembalikan HANYA JSON murni (tanpa markdown, tanpa penjelasan) dengan format:
{
  "valid": true atau false,
  "jenis": "plastik" atau "organik" atau "b3" atau "elektronik" atau "kertas" atau "logam" atau "campuran",
  "bahaya": "rendah" atau "sedang" atau "tinggi",
  "volume": "perkiraan jumlah/ukuran dalam kalimat singkat",
  "lokasi_konteks": "deskripsi singkat lingkungan sekitar tempat sampah berada",
  "saran": "saran penanganan dalam 1 kalimat bahasa Indonesia",
  "dampak_lingkungan": "dampak potensial jika tidak ditangani dalam 1 kalimat",
  "poin": angka integer sesuai jenis (plastik=50, organik=30, b3=100, elektronik=80, kertas=25, logam=60, campuran=40, tidak valid=0)
}

Aturan:
- Jika foto BUKAN sampah/limbah, set valid=false dan poin=0
- Jika foto adalah lingkungan bersih, valid=false
- Hanya kembalikan JSON, tidak ada teks lain di luar JSON`;

  try {
    const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: 'meta-llama/llama-4-scout-17b-16e-instruct',
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'image_url',
                image_url: {
                  url: `data:${mediaType};base64,${base64Image}`
                }
              },
              {
                type: 'text',
                text: prompt
              }
            ]
          }
        ],
        max_tokens: 512,
        temperature: 0.1
      })
    });

    if (!response.ok) {
      const errText = await response.text();
      console.error('Groq API Error:', response.status, errText);
      return res.status(502).json({ error: `Groq API error: ${response.status}` });
    }

    const data = await response.json();
    const raw = data.choices?.[0]?.message?.content || '';

    // Bersihkan dari markdown code block jika ada
    const cleaned = raw.replace(/```json[\s\S]*?```/g, m =>
      m.replace(/```json\n?/, '').replace(/\n?```/, '')
    ).replace(/```[\s\S]*?```/g, m =>
      m.replace(/```\n?/, '').replace(/\n?```/, '')
    ).trim();

    // Parse JSON
    let result;
    try {
      result = JSON.parse(cleaned);
    } catch {
      // Coba ekstrak JSON dari dalam teks
      const match = cleaned.match(/\{[\s\S]*\}/);
      if (match) {
        result = JSON.parse(match[0]);
      } else {
        return res.status(500).json({ error: 'Gagal memparse respons AI.', raw });
      }
    }

    return res.json({ success: true, result });

  } catch (err) {
    console.error('Server Error:', err);
    return res.status(500).json({ error: err.message || 'Terjadi kesalahan server.' });
  }
});

// ===== ROUTE: Health Check =====
app.get('/api/health', (req, res) => {
  const hasKey = !!process.env.GROQ_API_KEY && process.env.GROQ_API_KEY !== 'your_groq_api_key_here';
  res.json({
    status: 'ok',
    groq_configured: hasKey,
    model: 'meta-llama/llama-4-scout-17b-16e-instruct'
  });
});

// ===== SERVE FRONTEND =====
app.get('/*splat', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ===== ERROR HANDLER =====
app.use((err, req, res, next) => {
  if (err.code === 'LIMIT_FILE_SIZE') {
    return res.status(400).json({ error: 'Ukuran file terlalu besar. Maksimum 10MB.' });
  }
  res.status(500).json({ error: err.message });
});

app.listen(PORT, () => {
  const hasKey = !!process.env.GROQ_API_KEY && process.env.GROQ_API_KEY !== 'your_groq_api_key_here';
  console.log(`\n🌿 LingkunganKu Server berjalan di http://localhost:${PORT}`);
  console.log(`🔑 Groq API Key: ${hasKey ? '✅ Terkonfigurasi' : '❌ BELUM DISET — edit file .env'}`);
  console.log(`🤖 Model Vision: meta-llama/llama-4-scout-17b-16e-instruct\n`);
});
