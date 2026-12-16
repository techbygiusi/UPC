# HTTPS and reverse proxy

UPC serves plain HTTP on port 3000. Put it behind HTTPS before you use it over the internet. In all examples UPC runs on the same host, so set in `.env`:

```ini
PORTAL_BIND=127.0.0.1
FRONTEND_URL=https://upc.example.com
TRUSTED_IP_HEADER=none
```

and apply it with `docker compose up -d`. Use `TRUSTED_IP_HEADER=cf-connecting-ip` only when every request comes through Cloudflare.

The console, the terminal and remote desktop use WebSockets on `/api/console/ws` and `/api/rdp/ws`; the proxy must pass them through.

## Caddy (automatic certificates)

```caddyfile
upc.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

## nginx

```nginx
server {
    listen 443 ssl http2;
    server_name upc.example.com;
    ssl_certificate     /etc/letsencrypt/live/upc.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/upc.example.com/privkey.pem;
    client_max_body_size 0;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 3600s;
        proxy_buffering off;
    }
}
```

`client_max_body_size 0` and `proxy_buffering off` keep large file manager uploads and downloads working.

## Cloudflare Tunnel

Point the tunnel at `http://localhost:3000` and keep `TRUSTED_IP_HEADER=cf-connecting-ip`. If you use the Tiks, add a WAF skip rule for `/api/buddy-connector/*`, otherwise bot protection can block the node agents.

## Pangolin

Add UPC as an HTTP resource pointing to `http://<upc-host>:3000`. Pangolin is also what UPC itself uses to publish servers and apps, see the [Pangolin chapter](guide/pangolin-admin.md).
