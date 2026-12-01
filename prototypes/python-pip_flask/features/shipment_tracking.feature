# features/shipment_tracking.feature
# test: tests/integration/test_shipment_lifecycle.py   (source: spec.md AC1, AC2, AC3)
# test: tests/integration/test_shipment_history.py      (source: spec.md AC4)
# test: tests/integration/test_shipment_undelivered_listing.py (source: spec.md AC5)
# test: tests/integration/test_shipment_deletion.py     (source: spec.md AC6)
Feature: Kargo gönderisi takibi

  Scenario: Gönderi oluşturma ve teslim edildikten sonra güncelleme engelleme (AC1, AC2, AC3)
    Given geçerli bir alıcı adı, adres ve ağırlık içeren JSON gövde
    When bir create-shipment isteği gönderilir
    Then API oluşturulan gönderiyi üretilmiş bir id ile döner ve kayıt SQLite'ta saklanır
    Given en son durumu 'delivered' olmayan bir gönderi
    When o gönderi için bir durum güncelleme isteği gönderilir (preparing, in transit ya da delivered)
    Then güncelleme gönderinin durum geçmişine eklenir ve döndürülür/kalıcı hale gelir
    Given durumu 'delivered' olan bir gönderi
    When o gönderi için başka bir durum güncelleme isteği gönderilir
    Then API isteği bir hata yanıtıyla reddeder ve yeni bir geçmiş kaydı eklenmez

  Scenario: Tek bir gönderinin tam durum geçmişini alma (AC4)
    Given bir veya daha fazla durum güncellemesi kaydedilmiş bir gönderi
    When o gönderinin id'si için bir get-history isteği gönderilir
    Then API o gönderi için eksiksiz, sıralı durum güncelleme listesini döner

  Scenario: Teslim edilmemiş tüm gönderileri listeleme (AC5)
    Given teslim edilmiş ve edilmemiş gönderilerin karışık bir kümesi
    When bir list-undelivered-shipments isteği gönderilir
    Then API yalnızca en son durumu 'delivered' olmayan gönderileri döner

  Scenario: Bir gönderiyi durumundan bağımsız silme (AC6)
    Given teslim edilmiş ya da edilmemiş var olan bir gönderi
    When o gönderinin id'si için bir silme isteği gönderilir
    Then gönderi ve geçmişi kaldırılır, ve o id için sonraki bir istek bulunamadı döner
