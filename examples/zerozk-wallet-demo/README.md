# 0zk Wallet Demo

Extract the ZIP and run `node serve.mjs` with Node.js 22 or newer. Open
`http://127.0.0.1:32218` in a browser with an injected wallet. Ports 32218
and 32219 need to be free. Use an empty test account with BNB Smart Chain
selected.

Connect the account, click **打开并派生钱包**, and approve the fixed demo
message twice in the isolated wallet window. The calling page receives a
public `0zk1…` address. Click **签名验证钱包** to run the separate fixed
ownership check. The isolated wallet asks for authorization again, signs and
verifies the challenge in its Worker, and returns the outcome to the caller.

Try closing the wallet window, rejecting a prompt, refreshing and reopening
with the same account, and switching accounts or networks during a request.
The result belongs to the selected account and chain.

The demo uses its own versioned derivation profile. Use the addresses for
testing only and keep them unfunded. The demo runs from two loopback origins
and sends no chain transactions.
