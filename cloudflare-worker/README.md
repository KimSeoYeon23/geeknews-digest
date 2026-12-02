# Cloudflare Workers Cron 트리거 & 워치독

Mac이 꺼져 있어도 GitHub Actions `workflow_dispatch`를 정시에 호출하고, 미실행 시 Discord 에러 채널로 알리는 Cloudflare Worker입니다.

## 스케줄 (UTC → KST)
- `0 */2 * * *` → 매일 2시간마다 (09:00 KST 포함) `geeknews-digest` `digest.yml` 실행
- `37 22 * * 3` → 매주 목요일 07:37 KST `lottery-generator` `buy-lotto.yml` 실행
- `0 13 * * 4` → 매주 목요일 22:00 KST `lottery-generator` `fetch-stats.yml` (`target: pension`) 실행
- `30 12 * * 6` → 매주 토요일 21:30 KST `lottery-generator` `fetch-stats.yml` (`target: all`) 실행
- `35 * * * *` → 매시간 :35 클라우드 워치독 (실행 누락 시 Discord 에러 채널 경보)

## 배포 3단계

```bash
cd cloudflare-worker

# 1. Cloudflare 계정 로그인
npx wrangler login

# 2. 시크릿 등록
# GITHUB_TOKEN: geeknews-digest, lottery-generator 레포의 Actions Read/Write 권한 PAT
npx wrangler secret put GITHUB_TOKEN
npx wrangler secret put DISCORD_ERROR_WEBHOOK_URL

# 3. 배포
npx wrangler deploy
```

> 참고: `notion` 주간 업무 자동화는 로컬 macOS Claude CLI + Notion MCP를 사용하므로 기존 로컬 `LaunchAgent`(`com.claude.weekly-notion`)에서 실행됩니다.
