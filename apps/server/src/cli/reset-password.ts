import { eq } from 'drizzle-orm';
import { config } from '../config.js';
import { db, sqlClient } from '../db/client.js';
import { authTokens, users } from '../db/schema.js';
import { generateOpaqueToken, hashToken } from '../lib/crypto.js';

// SMTP 없는 셀프 호스팅 서버용 관리자 CLI 비밀번호 긴급 복구 스크립트
async function main(): Promise<void> {
    const emailArg = process.argv[2]?.trim().toLowerCase();
    if (!emailArg) {
        console.error('Usage: node dist/cli/reset-password.js <user-email>');
        process.exit(1);
    }

    const [user] = await db
        .select({ id: users.id, email: users.email })
        .from(users)
        .where(eq(users.email, emailArg))
        .limit(1);

    if (!user) {
        console.error(`User not found: ${emailArg}`);
        await sqlClient.end();
        process.exit(1);
    }

    const rawToken = generateOpaqueToken(32);
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

    await db.insert(authTokens).values({
        tokenHash: hashToken(rawToken),
        kind: 'password_reset',
        targetUserId: user.id,
        role: 'member',
        expiresAt
    });

    console.log(`One-time password reset URL (valid 24h) for ${user.email}:`);
    console.log(`${config.appUrl}/reset-password/${rawToken}`);
    await sqlClient.end();
}

main().catch(async (err) => {
    console.error(err);
    await sqlClient.end();
    process.exit(1);
});
