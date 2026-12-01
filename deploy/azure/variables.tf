variable "location" {
  type    = string
  default = "centralindia"
}
variable "name" {
  type    = string
  default = "nexacore"
}
variable "vm_size" {
  type    = string
  default = "Standard_B2s" # 2 vCPU / 4 GB
}
variable "disk_gb" {
  type    = number
  default = 40
}
variable "admin_username" {
  type    = string
  default = "azureuser"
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
