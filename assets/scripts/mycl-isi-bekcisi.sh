#!/bin/zsh -f
# MyCL ısı bekçisi (yalnız macOS). Isı "ağır" (düzey 2 ve üstü) olunca Düşük Güç Modu'nu açar, "normal" (0) olunca kapatır;
# 3 saniyede bir bakar; durunca modu kapalı bırakır. Yönetici hakkı ister: kullanıcı terminalde sudo ile başlatır, MyCL
# başlatmaz, şifre istemez. Kök sahipli bir yola kopyalanıp oradan çalıştırılır (MyCL Ayarlar'ı komutu gösterir).
# Dar tutulur: -f ile başlangıç dosyaları okunmaz, PATH sabit, araçlar tam yolla; dosya, ağ, başka program yok.
emulate -R zsh
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
unset IFS
level() { /usr/bin/notifyutil -g com.apple.system.thermalpressurelevel | /usr/bin/awk '{print $2}' }
mode()  { /usr/bin/pmset -g | /usr/bin/awk '/lowpowermode/{print $2}' }
trap '/usr/bin/pmset -a lowpowermode 0; print -r -- "$(/bin/date +%H:%M:%S) bekci durdu, mod kapali"; exit 0' INT TERM HUP
print -r -- "$(/bin/date +%H:%M:%S) bekci basladi"
while true; do
  l=$(level); m=$(mode)
  if [[ $l == <-> && $l -ge 2 && $m == 0 ]]; then /usr/bin/pmset -a lowpowermode 1; print -r -- "$(/bin/date +%H:%M:%S) isi=$l -> Dusuk Guc Modu ACILDI"; fi
  if [[ $l == <-> && $l -eq 0 && $m == 1 ]]; then /usr/bin/pmset -a lowpowermode 0; print -r -- "$(/bin/date +%H:%M:%S) isi=$l -> Dusuk Guc Modu KAPANDI"; fi
  /bin/sleep 3
done
