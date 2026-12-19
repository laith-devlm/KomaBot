CREATE TABLE otp_daily_send_budget (
  utc_day TEXT PRIMARY KEY CHECK (length(utc_day) = 10),
  attempts INTEGER NOT NULL CHECK (attempts >= 1)
);
