cd /home/user/vs11-spike; unset DATABASE_URL DIRECT_URL
N=${1:-20}; D="["; for i in $(seq -w 1 $N); do D="$D{\"id\":\"s$i\",\"name\":\"Shop $i\",\"office\":\"office.s$i.example\",\"websites\":{\"a1\":\"a.s$i.example\",\"a2\":\"b.s$i.example\"},\"photos\":\"/tmp/load/p$i\"},"; export VYRA_DB_S$i="postgresql://grace:grace_ci_only@localhost:5432/load_$i${LIMIT:+?connection_limit=$LIMIT}"; done
export VYRA_DIRECTORY="${D%,}]" GRACE_MULTI_BUSINESS=true NODE_ENV=production GRACE_ENV=demo GRACE_IMAGE_STORAGE=local PORT=${PORT:-4099} JWT_SECRET=$(printf 'a%.0s' {1..40}) LOVES_HASH_SECRET=$(printf 'b%.0s' {1..40}) MARKETING_TOKEN_KEY=$(printf 'c%.0s' {1..40})

exec taskset -c ${CORE:-0} node ${NODEFLAGS:-} --import tsx server/vyra.ts
