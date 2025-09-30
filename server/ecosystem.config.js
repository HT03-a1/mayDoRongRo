module.exports = {
  apps: [{
    name: 'quanlydongro-server',
    script: 'server.js',
    instances: 1, // Với 100 thiết bị, 1 instance đủ
    exec_mode: 'fork', // Không cần cluster mode
    max_memory_restart: '500M', // Restart nếu RAM > 500MB
    env: {
      NODE_ENV: 'production',
      PORT: 3001,
      DEVICE_SECRET: 'your-secret-key-here'
    },
    // Tối ưu cho 100 thiết bị
    node_args: [
      '--max-old-space-size=1024', // 1GB heap
      '--optimize-for-size'
    ],
    // Logging
    log_file: './logs/combined.log',
    out_file: './logs/out.log',
    error_file: './logs/error.log',
    log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
    // Auto restart
    watch: false,
    ignore_watch: ['node_modules', 'logs', 'data'],
    // Health check
    health_check_grace_period: 3000
  }]
};
