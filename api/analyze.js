// api/analyze.js — Vercel Serverless Function
// Menerima foto (multipart/form-data), kirim ke Groq Vision API, balas JSON.

export const config = {
  api: {
    bodyParser: false, // kita parse manual karena multipart/form-data
  },
};

function parseMultipart(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      try {
        const buffer = Buffer.concat(chunks);
        const contentType = req.headers['content-type'] || '';
        const boundaryMatch = contentType.match(/boundary=(.+)$/);
        if (!boundaryMatch) return reject(new Error('Boundary tidak ditemukan di Content-Type'));
        const boundary = '--' + boundaryMatch[1];

        const bufStr = buffer.toString('binary');
        const parts = bufStr.split(boundary).slice(1, -1); // buang prefix kosong & "--" akhir

        let fileBuffer = null;
        let mimeType = 'image/jpeg';

        for (const part of parts) {
          if (part.includes('name="foto"')) {
            const mimeMatch = part.match(/Content-Type:\s*([^\r\n]+)/i);
            if (mimeMatch) mimeType = mimeMatch[1].trim();

            const headerEndIndex = part.indexOf('\r\n\r\n');
            if (headerEndIndex === -1) continue;

            let body = part.slice(headerEndIndex + 4);
            // buang trailing \r\n sebelum boundary berikutnya
            body = body.slice(0, body.lastIndexOf('\r\n'));

            fileBuffer = Buffer.from(body, 'binary');
          }
        }

        if (!fileBuffer) return reject(new Error('File foto tidak ditemukan dalam form-data'));
        resolve({ fileBuffer, mimeType });
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method tidak diizinkan' });
  }

  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey || apiKey === 'your_groq_api_key_here') {
    return res.status(500).json({ error: 'GROQ_API_KEY belum dikonfigurasi di environment variable Vercel' });
  }

  let fileBuffer, mimeType;
  try {
    const parsed = await parseMultipart(req);
    fileBuffer = parsed.fileBuffer;
    mimeType = parsed.mimeType;
  } catch (err) {
    return res.status(400).json({ error: 'Gagal membaca foto yang dikirim', detail: err.message });
  }

  if (fileBuffer.length > 10 * 1024 * 1024) {
    return res.status(400).json({ error: 'Ukuran file terlalu besar. Maksimum 10MB.' });
  }

  const base64Image = fileBuffer.toString('base64');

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
    const groqResponse = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'meta-llama/llama-4-scout-17b-16e-instruct',
        messages: [
          {
            role: 'user',
            content: [
              { type: 'image_url', image_url: { url: `data:${mimeType};base64,${base64Image}` } },
              { type: 'text', text: prompt },
            ],
          },
        ],
        max_tokens: 512,
        temperature: 0.1,
      }),
    });

    if (!groqResponse.ok) {
      const errText = await groqResponse.text();
      console.error('Groq API Error:', groqResponse.status, errText);
      return res.status(502).json({ error: `Groq API error: ${groqResponse.status}`, detail: errText });
    }

    const data = await groqResponse.json();
    const raw = data.choices?.[0]?.message?.content || '';

    const cleaned = raw
      .replace(/```json[\s\S]*?```/g, (m) => m.replace(/```json\n?/, '').replace(/\n?```/, ''))
      .replace(/```[\s\S]*?```/g, (m) => m.replace(/```\n?/, '').replace(/\n?```/, ''))
      .trim();

    let result;
    try {
      result = JSON.parse(cleaned);
    } catch {
      const match = cleaned.match(/\{[\s\S]*\}/);
      if (match) {
        result = JSON.parse(match[0]);
      } else {
        return res.status(500).json({ error: 'Gagal memparse respons AI.', raw });
      }
    }

    return res.status(200).json({ success: true, result });
  } catch (err) {
    console.error('Server Error:', err);
    return res.status(500).json({ error: err.message || 'Terjadi kesalahan server.' });
  }
}
