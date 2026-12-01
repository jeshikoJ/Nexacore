variable "region" {
  type    = string
  default = "ap-south-1"
}
variable "name" {
  type    = string
  default = "nexacore"
}
variable "instance_type" {
  type    = string
  default = "t3.medium" # 2 vCPU / 4 GB — the installer (PHP, MariaDB, mail) needs >= 2 GB
}
variable "disk_gb" {
  type    = number
  default = 40
}
variable "public_key_path" {
  type    = string
  default = "~/.ssh/id_ed25519.pub"
}
variable "admin_cidr" {
  type        = string
  description = "Your public IP as CIDR, e.g. 49.37.1.2/32. Limits SSH and the panel (2083)."
}
variable "enable_dns" {
  type    = bool
  default = false
}
variable "enable_mail" {
  type    = bool
  default = false
}
variable "enable_ftp" {
  type    = bool
  default = false
}
