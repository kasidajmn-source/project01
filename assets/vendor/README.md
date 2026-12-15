# ไลบรารีที่เก็บในเว็บเอง (โหลดเฉพาะตอนนำเข้า BOQ จาก PDF)

| โฟลเดอร์ | ไลบรารี | เวอร์ชัน | สัญญาอนุญาต |
|---|---|---|---|
| `pdfjs/` | pdf.js (Mozilla) — legacy build | 6.5.438 | Apache-2.0 (`pdfjs/LICENSE.txt`) |
| `tesseract/` | Tesseract.js + tesseract.js-core (LSTM, SIMD/ไม่ SIMD) | 6.0.1 / 6.1.2 | Apache-2.0 (`tesseract/LICENSE.txt`, `tesseract/core/LICENSE.txt`) |
| `tesseract/lang/` | ข้อมูลภาษา tha, eng (tessdata best_int 4.0.0) | 4.0.0 | Apache-2.0 |

- ไม่อยู่ในรายการไฟล์ที่แอปเก็บล่วงหน้า (sw.js) — เบราว์เซอร์โหลดเมื่อใช้งานครั้งแรก
- อัปเดต: `npm i pdfjs-dist tesseract.js @tesseract.js-data/tha @tesseract.js-data/eng` แล้วคัดลอกไฟล์เดียวกันมาแทน
