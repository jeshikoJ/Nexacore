output "public_ip" {
  value = aws_eip.nexacore.public_ip
}
output "ssh" {
  value = "ssh ubuntu@${aws_eip.nexacore.public_ip}"
}
output "panel_url" {
  value = "https://${aws_eip.nexacore.public_ip}:2083"
}
