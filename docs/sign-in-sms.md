# Real sign-in codes by SMS

Everyone signs in with their mobile number and a 6-digit code. The API makes a random
code (only its hash is kept, it expires in 5 minutes, 5 tries) and texts it through
[2Factor](https://2factor.in), an Indian SMS OTP provider. Code: `apps/api/src/sms.ts`.

## Turn it on

1. Make a 2Factor account and add credit. Copy the **API key** from the dashboard.
2. Render → `enticra-school-api` → **Environment**, add:
   - `SMS_PROVIDER` = `2factor`
   - `TWOFACTOR_API_KEY` = the key
   - `TWOFACTOR_TEMPLATE` = optional, the name of your own approved OTP template
     (leave it out to use 2Factor's standard OTP message)
3. Remove `DEMO_LOGIN` (or set it to empty) and save; Render redeploys. While
   `DEMO_LOGIN=1` every code is 123456 and **no SMS is sent**.
4. Check `https://<vercel-url>/api/health`: `"signInCodes":"sms:2factor"` means codes go by SMS.
   `"log"` means no provider is set, so nobody can sign in. `"demo"` means demo login is on.
5. Sign in with a real number that the school has added (a teacher from People → Teachers).

If 2Factor refuses or is down, the login page says "We could not send the code just now"
and the reason (never the key or code) is in the Render log as `[otp] could not send code`.

## Before real school data

Demo login must be off. It lists every sample account on the login page and lets anyone
in with 123456.
