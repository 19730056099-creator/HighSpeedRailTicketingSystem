# 1) 先停后端（Ctrl+C 或 kill java 进程），避免清库瞬间有写入
# 2) ⚠️ 车次三表必须一起清——SeedService 见 orders 为空就重插车次，
#    漏清会报 Duplicate entry 'G1' for key 'train.uk_no' 无限崩溃重启（缺陷 B）
mysql -S /tmp/hsr-cs-v9/mysql.sock -uroot hsr_ticketing <<'SQL'
SET FOREIGN_KEY_CHECKS=0;
TRUNCATE TABLE op_log; TRUNCATE TABLE seat_occupancy; TRUNCATE TABLE order_passenger;
TRUNCATE TABLE orders; TRUNCATE TABLE waitlist; TRUNCATE TABLE passenger; TRUNCATE TABLE `user`;
TRUNCATE TABLE train_price; TRUNCATE TABLE train_stop; TRUNCATE TABLE train;
SET FOREIGN_KEY_CHECKS=1;
SQL
# 3) 重启后端：SeedService 检测到 orders 为空，自动重播 3 账号 + 4 车次 + 19 订单
#    验证：curl http://localhost:8080/api/health → orders:19
