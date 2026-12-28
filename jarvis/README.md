# J.A.R.V.I.S. — Claude ile kişisel asistan

Tarayıcıda çalışan, Claude tabanlı bir asistan. Sunucu gerekmez.

## Modlar
- **⚡ J.A.R.V.I.S.**: günlük işler, sorular, haber ve hava durumu (web araması ile)
- **🎯 Sınav Koçu**: konuyu anlatır, sonra soru sorup seni test eder
- **📚 Ödev Yardımcısı**: soruyu adım adım çözer, fotoğraf veya PDF'i okur
- **🗓️ Çalışma Planı**: gün gün çalışma programı hazırlar

Ayrıca: 🎙️ sesle yazma (Chrome/Edge), 🔊 sesli okuma, fotoğraf yapıştırma/sürükleme, sohbet geçmişi.

## Kullanım
1. `jarvis/index.html` dosyasını tarayıcıda aç (ya da GitHub Pages'i aç: Settings → Pages → branch, root; sonra `/jarvis/` adresine git).
2. ⚙️ Ayarlar'a Anthropic API anahtarını gir: https://platform.claude.com/settings/keys
3. Mod seç ve yaz.

Anahtar yalnızca senin tarayıcında (`localStorage`) durur ve doğrudan `api.anthropic.com`'a gönderilir.
Sayfayı başkalarıyla paylaşırsan herkes kendi anahtarını girmeli; kendi anahtarını başkasının bilgisayarında bırakma.

## Geliştirme
```bash
cd jarvis && npm install && npm run build
```
Kaynak `src/main.js`, çıktı `app.bundle.js` (repoda hazır, derlemeden de çalışır).
