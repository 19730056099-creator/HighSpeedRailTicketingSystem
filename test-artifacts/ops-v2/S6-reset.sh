#!/usr/bin/env bash
# 步骤6：重置公网演示库为干净种子态（DEPLOYMENT.md §11 正确流程：车次三表必须一起清）
set -o pipefail
MY="/opt/hsr/backend/.my.cnf"
T0=$(date +%s)
echo "开始重置: $(date '+%F %T')"

echo "--- 6.1 停后端，避免清库瞬间有写入 ---"
sudo systemctl stop hsr-backend
echo "is-active: $(systemctl is-active hsr-backend)  耗时 $(( $(date +%s) - T0 )) 秒"

echo "--- 6.2 清空 10 张业务表（含 train / train_stop / train_price）---"
sudo mysql --defaults-extra-file=$MY hsr_ticketing <<'SQL'
SET FOREIGN_KEY_CHECKS=0;
TRUNCATE TABLE op_log; TRUNCATE TABLE seat_occupancy; TRUNCATE TABLE order_passenger;
TRUNCATE TABLE orders; TRUNCATE TABLE waitlist; TRUNCATE TABLE passenger; TRUNCATE TABLE `user`;
TRUNCATE TABLE train_price; TRUNCATE TABLE train_stop; TRUNCATE TABLE train;
SET FOREIGN_KEY_CHECKS=1;
SQL
echo "truncate exit=$?"

echo "--- 6.3 确认已空 ---"
sudo mysql --defaults-extra-file=$MY -N -B hsr_ticketing -e "select concat('orders=',(select count(*) from orders),' train=',(select count(*) from train),' waitlist=',(select count(*) from waitlist),' user=',(select count(*) from `user`),' op_log=',(select count(*) from op_log))"

echo "--- 6.4 启动后端，等 SeedService 自动重播 ---"
sudo systemctl start hsr-backend
for i in $(seq 1 40); do
  sleep 1
  H=$(curl -s -m 3 http://127.0.0.1:8080/api/health 2>/dev/null)
  echo "$H" | grep -q '"orders":19' && { echo "播种完成，停机合计 $(( $(date +%s) - T0 )) 秒"; break; }
done
echo "health: $H"
echo "--- 6.5 播种日志 ---"
sudo journalctl -u hsr-backend --since '-2min' --no-pager -o short-iso | grep -E "种子|Started|ERROR|Exception" | tail -4
echo "--- 6.6 库内种子复核（候补号应为 HB0001/HB0002）---"
sudo mysql --defaults-extra-file=$MY -N -B hsr_ticketing -e "
select concat('候补: max(id)=',(select ifnull(max(id),0) from waitlist),' count=',(select count(*) from waitlist),' codes=',ifnull((select group_concat(code order by id) from waitlist),'-'));
select concat('订单状态: ',group_concat(concat(status,'=',c) separator ' / ')) from (select status,count(*) c from orders group by status) t;
select concat('账号=',(select count(*) from `user`),' 车次=',(select group_concat(no order by id) from train),' 占用=',(select count(*) from seat_occupancy),' 乘车人=',(select count(*) from passenger),' op_log=',(select count(*) from op_log));"
echo "结束时间: $(date '+%F %T')"
