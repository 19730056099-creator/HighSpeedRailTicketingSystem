#!/usr/bin/env bash
# 步骤8.2 冒烟后重置回干净种子态 + 最终基线备份 + 上线复核
set -o pipefail
MY=/opt/hsr/backend/.my.cnf
T0=$(date +%s)
q(){ sudo mysql --defaults-extra-file=$MY -N -B hsr_ticketing -e "$1"; }

echo "=== A. 冒烟造成的脏数据（重置前）==="
q "select concat('orders=',(select count(*) from orders),' op_log=',(select count(*) from op_log),' waitlist=',(select count(*) from waitlist))"

echo "=== B. 停止后端 -> 清 10 表（含车次三表）-> 启动 ==="
sudo systemctl stop hsr-backend
sudo mysql --defaults-extra-file=$MY hsr_ticketing <<'SQL'
SET FOREIGN_KEY_CHECKS=0;
TRUNCATE TABLE op_log; TRUNCATE TABLE seat_occupancy; TRUNCATE TABLE order_passenger;
TRUNCATE TABLE orders; TRUNCATE TABLE waitlist; TRUNCATE TABLE passenger; TRUNCATE TABLE `user`;
TRUNCATE TABLE train_price; TRUNCATE TABLE train_stop; TRUNCATE TABLE train;
SET FOREIGN_KEY_CHECKS=1;
SQL
echo "truncate exit=$?"
sudo systemctl start hsr-backend
H=""
for i in $(seq 1 40); do sleep 1; H=$(curl -s -m 3 http://127.0.0.1:8080/api/health); echo "$H" | grep -q '"orders":19' && break; done
echo "health: $H  | 本轮停机 $(( $(date +%s) - T0 )) 秒"

echo "=== C. 最终干净态复核 ==="
q "select concat('订单总数=',count(*)) from orders"
q "select concat(status,'=',count(*)) from orders group by status"
q "select concat('候补 id/code/status: ',group_concat(concat(id,':',code,':',status) order by id separator ' , ')) from waitlist"
q "select concat('账号=',(select count(*) from user),' 车次=',(select group_concat(no order by id) from train),' 占用=',(select count(*) from seat_occupancy),' 乘车人=',(select count(*) from passenger),' op_log=',(select count(*) from op_log))"
q "select concat('种子开车时间核对 G1 首单 depart_at=',depart_at,' travel_date=',travel_date) from orders order by id limit 1"
echo "-- 候补号是否全为四位新规则 --"
q "select concat('非6位(HB+4位)号条数=',count(*)) from waitlist where char_length(code)<>6"

echo "=== D. 最终基线备份 ==="
sudo -u hsr /opt/hsr/backup.sh
sudo ls -la --time-style=long-iso /opt/hsr/backups/ | tail -3

echo "=== E. 公网三层复核 ==="
curl -s -m 10 http://127.0.0.1/api/health; echo
curl -s -m 10 -o /dev/null -w 'nginx 首页: %{http_code}\n' http://127.0.0.1/
systemctl is-active hsr-backend nginx mysql | tr '\n' ' '; echo
echo "-- 后端自 16:23 起有无 ERROR/异常 --"
sudo journalctl -u hsr-backend --since '16:23' --no-pager -o cat | grep -icE "ERROR|Exception" 
echo "-- 内存/磁盘 --"
free -m | sed -n 2p; df -h / | tail -1
echo "-- 对外端口 --"
sudo ss -lntp | grep -E ':(80|8080|3306|22) ' | awk '{print $4}' | sort -u | tr '\n' ' '; echo
echo "完成: $(date '+%F %T')"
