# agent-miner

Bir fikirle başlarsın: planlayıcıyla konuşursun, o projeyi kurar ve işi görevlere böler; geliştirici ve test ajanları görevleri sırayla bitirir. Claude Code ajanlarını (planlayıcı, geliştirici, test) Mac'inde tmux'ta çalıştırır, hepsini tek bir yerel dashboard'dan izlersin ve yönetirsin. Bir görev panosu vardır: fazlar ve altında görevler. Planlayıcı görevleri geliştiricilere dağıtır, test ajanı onaylayınca sıradakine geçer.

Herhangi bir projede çalışır. Projeye özel tek şey, projenin kendi reposundaki küçük bir ayar dosyası ve ajan tanımlarıdır.

- Ajan başına: durum (çalışıyor, seni bekliyor, boşta), şu an ne yaptığı, bağlam doluluğu, maliyet (oturum, bugün, toplam), model, branch, son olaylar.
- Karttan prompt gönderme, izin sorusunu onaylama ya da durdurma, modeli değiştirme, terminalin son satırlarını görme.
- Görev panosu: faz ve görev ekleme, durum, atanan, branch, bağımlılık, notlar. "Dağıtımı başlat" ile planlayıcı işi kendisi yürütür.
- Birden çok proje: üstte proje sekmeleri, her birinde klasörü ve GitHub linki. "+ Proje" ile yeni proje ya da var olan klasör. Plan limitleri (5 saatlik, haftalık) üst barda.
- Veritabanı yok: her şey `~/.agent-miner/` altında JSON.
- Telefondan: Tailscale üzerinden, token ile.

Gereken: macOS ya da Linux, Node 18+, git, tmux (`brew install tmux`), Claude Code (`claude`). npm bağımlılığı yok.

## Kurulum

```bash
git clone https://github.com/onuracikgoz/agent-miner ~/myprojects/agent-miner
~/myprojects/agent-miner/bin/agent-miner install   # agent-miner komutunu PATH'e ekler
```

## Sıfırdan proje

Dashboard'da **+ Maden → Yeni proje**, ya da:

```bash
agent-miner new "Balık Oyunu"     # ~/agent-miner-projects/balik-oyunu (--dir ile başka yer)
```

1. Boş bir git reposu açılır, içinde sadece planlayıcı başlar (aşama: `kickoff`).
2. Dashboard'da planlayıcıya fikrini yaz. Özetler, birkaç soru sorar (platform, teknoloji, ilk sürümün kapsamı, kurallar), bir öneri yapar; anlaşana kadar tartışırsınız.
3. Onaylayınca projeyi o kurar: `CLAUDE.md`, `docs/fikir.md`, `docs/fazlar.md`, projeye göre ajan talimatları, test komutu, ekip (dev1, tester) ve panoda fazlar ve görevler. Commit'ler ve `agent-miner up` ile ekibi başlatır.
4. **Dağıtımı başlat**: görevler sırayla yapılır (aşağıda Görev akışı).

Projelerin varsayılan klasörü `~/agent-miner-projects`; değiştirmek için `~/.agent-miner/config.json` içine `{ "projectsRoot": "~/projects" }` ya da `AGENT_MINER_PROJECTS`. Remote şart değil; GitHub reposu açarsan ajanlar branch'leri oraya push'lar.

## Var olan bir projeye ekleme

Dashboard'da **+ Maden → Var olan proje** (klasör yolu), ya da proje klasöründe `agent-miner up` (`agent-miner init` sadece dosyaları ekler).

1. Projeye `.claude/agent-miner.json` (aşama: `onboard`, ekipte sadece planlayıcı) ve `.claude/agents/{planner,developer,tester}.md` eklenir. Projenin aynı adlı kendi ajan dosyaları varsa `.claude/agent-miner-onceki/`'ye alınır. Kodun hiçbir yerine dokunulmaz.
2. Planlayıcıya "projeyi incele" yaz. README, `CLAUDE.md`, `docs/`, paket ve derleme dosyalarını, klasör yapısını okur, projeyi özetler, bilmediklerini sorar.
3. Bir düzen önerir: `CLAUDE.md`, konu başına `docs/` dosyaları, projeye özel ajan kuralları, test komutu, ekip ve panoda fazlar ve görevler. Anlaşana kadar tartışırsınız.
4. Onaylayınca yazar, `agent/onboard` branch'ine commit atar, ekibi başlatır. Merge'ü sen yaparsın.

Ayar dosyası zaten olan bir projede `up` doğrudan ekibi başlatır.

Elle düzenlemek istersen:

`.claude/agent-miner.json`:

```json
{
  "project": "projem",
  "baseBranch": "main",
  "testCommand": "npm test",
  "agents": [
    { "name": "planner", "agent": "planner", "dir": "main" },
    { "name": "dev1", "agent": "developer", "dir": "worktree", "permissionMode": "acceptEdits" },
    { "name": "tester", "agent": "tester", "dir": "main", "model": "haiku" }
  ],
  "allow": [],
  "deny": []
}
```

| Alan | Anlamı |
|---|---|
| `project` | Dashboard'daki adı |
| `stage` | `kickoff`: yeni proje, sadece planlayıcı, fikir konuşuluyor. `onboard`: var olan proje, sadece planlayıcı, projeyi inceliyor. `build` (varsayılan): ekip çalışıyor |
| `baseBranch` | Worktree'ler `origin/<baseBranch>`'ten açılır; ajanlar bu branch'e push edemez |
| `testCommand` | Test ajanının çalıştırdığı komut. `{branch}` yerine test edilecek branch gelir |
| `agents[].agent` | `.claude/agents/<agent>.md` |
| `agents[].dir` | `main` (repo), `worktree` (ajana özel git worktree, `../<repo>-worktrees/<ad>`) ya da göreli yol |
| `agents[].permissionMode` | `default`, `acceptEdits`, `plan` … |
| `agents[].model` | `haiku`, `sonnet`, `opus` (boşsa ajan dosyasındaki) |
| `agents[].addDirs` | Ajanın ayrıca erişeceği klasörler (repoya göreli, mutlak ya da `~/…`) |
| `allow`, `deny` | Sadece bu ajanlara eklenen izin kuralları |

`.claude/agents/*.md`: şablonlar genel akışı anlatır. Projenin kurallarını (`CLAUDE.md`), hızlı test komutlarını, dokunulmaması gerekenleri ekle.

## Günlük kullanım

```bash
agent-miner up          # proje klasöründe: ajanlar + dashboard, tarayıcı açılır (http://127.0.0.1:7380)
agent-miner attach      # tmux panellerine bak (Ctrl-b n / p, çıkmak için Ctrl-b d; ajanlar çalışmaya devam eder)
agent-miner down        # projenin ajanlarını kapat
```

İlk açılışta Claude Code her yeni klasör için "bu klasöre güveniyor musun" diye sorar; ajanın terminalindeki **Onayla** ile geçebilirsin.

### Ekran

Dashboard bir maden sahnesi. Her proje üstte bir maden sekmesi, her ajan bir madenci: planlayıcı masasında plan çizer (ustabaşı), geliştirici damarı kazar, test ajanı cevherleri büyüteçle inceler. Çalışırken animasyonla çalışır, boştayken bekler, uzun süre boşsa uyur, onay beklerken başında kırmızı **!** yanar (istersen sesle de uyarır). Test geçen görevler soldaki vagonda cevher olarak birikir.

- Madencinin üstündeki tabela: ad, bugün harcanan para, aktif görev başlığı, bağlam doluluğu.
- **Madenciye tıkla**: ajanın gerçek terminali açılır (xterm.js, tmux'a bağlı). Claude'u Terminal'deki gibi kullanırsın: `/` komutları, ok tuşlarıyla seçim, login. Altındaki Esc, Tab, ↑, ↓, Enter, Ctrl-C düğmeleri telefonda işe yarar. Geçmişi fare tekerleğiyle ya da telefonda parmakla kaydırırsın; en alta inince canlıya döner. Metin seçip kopyalamak için Mac'te Option, diğerlerinde Shift basılıyken sürükle. Pencereyi kapatmak ajanı durdurmaz.
- Tabeladaki **i**: ayrıntılar (model seçimi, branch, klasör, son olaylar).
- **📜 Görevler**: sağdan açılan defter. Fazlar ve görevler, testler, proje ayarı.
- **🖼 Görseller**: ajanların gösterdiği resimler (ekran görüntüsü, render, grafik). Ajan `agent-miner show <resim|klasör…> --title "…" --task T3` der; yeni resim gelince madencinin tabelasında 🖼 yanar. Resme tıklayınca tam ekran açılır: ← → aynı gönderinin resimleri, ↑ ↓ diğer gönderiler, telefonda kaydırarak.
- Üst bar: bugünün toplam harcaması ve plan limitleri.

Telefonda madenciler büyük görünür, yana kaydırarak gezersin.

### Görev akışı

1. Dashboard'da **📜 Görevler** defterini aç, **+ Faz** ve **+ Görev** ile işleri gir, ya da planlayıcıya anlat: "Pazar panosunu fazlara ve görevlere böl." O `agent-miner board …` ile panoya yazar.
2. **Dağıtımı başlat**: otomatik dağıtımı açar ve planlayıcıyı uyandırır.
3. Planlayıcı boştaki geliştiriciye sıradaki görevi verir (bağımlılıkları bitmiş, faz sırasıyla). Geliştirici kendi worktree'sinde `agent/T#-…` branch'i açar, kodlar, push'lar, planlayıcıya "hazır" der.
4. Planlayıcı test ajanına gönderir. Test geçerse görev **Test geçti, merge bekliyor** olur ve geliştiriciye sıradaki görev gider. Kalırsa rapor nota yazılır, geliştirici düzeltir. Üç kez kalan görev **Takıldı** olur ve sana sorulur.
5. Merge'ü sen yaparsın, sonra görevi **Bitti**'ye çekersin.

Otomatik dağıtım kapalıyken planlayıcı sadece sana cevap verir. Her el değiştirme planlayıcıya bir mesajdır; Pro planında limitleri üst bardan izle.

Durumlar: `todo` Yapılacak, `doing` Yapılıyor, `testing` Testte, `failed` Testten kaldı, `passed` Test geçti, `merged` Bitti, `blocked` Takıldı.

### Komutlar

```
agent-miner new "Ad" [--dir …]             sıfırdan proje
agent-miner init [klasör]                  var olan projeye ekle
agent-miner up [klasör] [ajan…]            ajanları başlat (çalışmayanları)
agent-miner board                          pano
agent-miner board show T3 | next
agent-miner board phase "Faz adı" [--note …]
agent-miner board add F1 "Başlık" [--desc …] [--deps T1,T2]
agent-miner board set T3 status=doing assignee=dev1 branch=agent/T3-x
agent-miner board note T3 "metin"
agent-miner board auto on|off
agent-miner agents                         ajanlar ve durumları
agent-miner send dev1 "metin"              ajana prompt
agent-miner key dev1 escape|enter          tuş
agent-miner screen dev1                    terminalin son satırları
agent-miner worktree new|rm|list [ad]
agent-miner status | stop <ajan> | dash
agent-miner help
```

Proje, komutu çalıştırdığın klasörden (ya da ajanların ortamından) bulunur; başka yerden `--project <ad>` ver.

## Telefondan

Dashboard prompt gönderebildiği için internete açılmaz. Telefon Mac'e Tailscale ile bağlanır (kişisel kullanımda ücretsiz, cihazların arasında özel ağ).

1. Mac'e ve telefona Tailscale kur, aynı hesapla gir. İsteğe bağlı `brew install qrencode`.
2. `agent-miner phone`: dashboard'u Tailscale adresinde de açar, telefon adresini ve QR kodunu yazar.
3. QR'ı okut. Token bir kez girilince çerezde kalır.

Mac'in kendi tarayıcısı token istemez; Tailscale adresinden gelen her istek ister. Token `~/.agent-miner/dash-token`; yenilemek için dosyayı silip `agent-miner phone`.

## Nasıl çalışır

- `agent-miner up` her ajanı tmux'ta `claude --agent <ad> --settings ~/.agent-miner/projects/<proje>/claude-settings.json` ile başlatır. O ayar dosyası hook'ları ve statusline'ı bu araca bağlar, ajanlara `agent-miner` komutlarına izin verir, `baseBranch`'e push, force push, `gh pr merge`, `git reset --hard`, `rm -rf`, `.env` okumayı yasaklar. Elle açtığın `claude` oturumları etkilenmez.
- Hook'lar (`hooks/hook.mjs`) durumu ve aktiviteyi, statusline (`hooks/statusline.mjs`) model, bağlam, maliyet ve plan limitlerini JSON'a yazar.
- Dashboard (`dashboard/serve.mjs`, bağımlılıksız Node) bu JSON'ları okur, panoyu yönetir, prompt'ları `tmux paste-buffer` ile ajanın paneline yazar.
- Maliyet, Claude Code'un hesapladığı API karşılığıdır. Abonelikte token başına ödeme yoksa ajanları karşılaştırmak için kullan; asıl sınır plan limitleridir.

```
~/.agent-miner/
  dash-token
  projects/<proje>/
    project.json  board.json  claude-settings.json
    agents/<ajan>/hook.json status.json events.jsonl sessions/<oturum>.json
    tests/<id>.json        projenin test scripti yazarsa dashboard'da "Testler" tablosu
```

Test sonucu dosyası (isteğe bağlı): `{ "branch", "commit", "kind", "status": "running|passed|failed|error", "total", "passed", "failed", "startedAt", "seconds" }`.

Ortam değişkenleri: `AGENT_MINER_HOME` (varsayılan `~/.agent-miner`), `PORT` (7380), `AGENT_MINER_CLAUDE` (claude yerine başka bir komut), `AGENT_MINER_TOKEN`.

## Geliştirme

```bash
npm test                  # pano kuralları (node:test)
node dashboard/serve.mjs  # sadece dashboard
```
