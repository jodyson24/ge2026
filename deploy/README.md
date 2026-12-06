# Oracle VPS web entry

The API runs under the `jodyson` PM2 account from `/home/jodyson/apps/ge2026` and binds to `127.0.0.1:4000`. Nginx owns public ports 80 and 443. The VPS checkout contains a protected `.env` and `storage/dashboard-password`; neither belongs in Git. Nginx and Let's Encrypt were configured on 6 December 2026. Certbot renewal is enabled.

After the DNS A record for `ge26.sivarenterprise.com` points only to the VPS and the administrator has reviewed the site file:

```sh
sudo install -m 644 deploy/nginx-ge2026.conf /etc/nginx/sites-available/ge2026
sudo ln -s /etc/nginx/sites-available/ge2026 /etc/nginx/sites-enabled/ge2026
sudo nginx -t
sudo systemctl reload nginx
sudo certbot --nginx -d ge26.sivarenterprise.com --redirect
curl -fsS https://ge26.sivarenterprise.com/healthz
```

Do not open RSVP publicly until SMTP sender and delivery have been tested, or clearly communicate that confirmations are not being delivered. The current deployment has no SMTP credentials or R2 media keys. Verify the resulting certificate, root page, RSVP, private pass handling, dashboard sign-in, and gallery on mobile devices. Check `pm2 logs ge2026` for startup errors without printing `.env`.

PM2 currently has no boot service and `jodyson` has no login linger. An administrator should set up PM2 startup and verify it with a controlled reboot before relying on the site for the event. Run `pm2 startup systemd -u jodyson --hp /home/jodyson` as `jodyson`, execute the printed sudo command in an administrator terminal, then run `pm2 save`. Confirm `systemctl is-enabled pm2-jodyson` and that `/healthz` recovers after reboot. Do not reboot during live guest activity without an outage window.
