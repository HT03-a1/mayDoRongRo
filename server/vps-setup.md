# Hướng dẫn setup VPS cho 100 thiết bị

## 1. Cấu hình VPS khuyến nghị
```
CPU: 4 vCPU
RAM: 8GB
Storage: 100GB SSD
Bandwidth: Unlimited
OS: Ubuntu 22.04 LTS
```

## 2. Cài đặt Node.js
```bash
# Cập nhật hệ thống
sudo apt update && sudo apt upgrade -y

# Cài đặt Node.js 18 LTS
curl -fsSL https://deb.nodesource.com/setup_18.x | sudo -E bash -
sudo apt-get install -y nodejs

# Cài đặt PM2
sudo npm install -g pm2
```

## 3. Cài đặt Nginx (Reverse Proxy)
```bash
sudo apt install nginx -y

# Cấu hình Nginx
sudo nano /etc/nginx/sites-available/quanlydongro
```

## 4. Cấu hình Firewall
```bash
sudo ufw allow 22    # SSH
sudo ufw allow 80    # HTTP
sudo ufw allow 443   # HTTPS
sudo ufw enable
```

## 5. Cài đặt SSL (Let's Encrypt)
```bash
sudo apt install certbot python3-certbot-nginx -y
sudo certbot --nginx -d yourdomain.com
```

## 6. Deploy ứng dụng
```bash
# Clone code
git clone your-repo.git
cd quanlydongro-server

# Cài đặt dependencies
npm install

# Cấu hình environment
cp config.env.example .env
nano .env

# Khởi động với PM2
pm2 start ecosystem.config.js
pm2 save
pm2 startup
```

## 7. Monitoring
```bash
# Cài đặt monitoring
pm2 install pm2-logrotate
pm2 monit
```

## 8. Backup tự động
```bash
# Tạo script backup
nano backup.sh
chmod +x backup.sh

# Crontab backup hàng ngày
crontab -e
# Thêm: 0 2 * * * /path/to/backup.sh
```
