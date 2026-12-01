terraform {
  required_version = ">= 1.5"
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 5.0" }
  }
}

provider "aws" {
  region = var.region
}

data "aws_ssm_parameter" "ubuntu" {
  name = "/aws/service/canonical/ubuntu/server/24.04/stable/current/amd64/hvm/ebs-gp3/ami-id"
}

data "aws_vpc" "default" {
  default = true
}

resource "aws_key_pair" "nexacore" {
  key_name   = "${var.name}-key"
  public_key = file(var.public_key_path)
}

resource "aws_security_group" "nexacore" {
  name        = "${var.name}-sg"
  description = "NexaCore panel server"
  vpc_id      = data.aws_vpc.default.id

  # SSH + panel only from your IP (admin_cidr)
  ingress {
    description = "SSH"
    from_port   = 22
    to_port     = 22
    protocol    = "tcp"
    cidr_blocks = [var.admin_cidr]
  }
  ingress {
    description = "Panel"
    from_port   = 2083
    to_port     = 2083
    protocol    = "tcp"
    cidr_blocks = [var.admin_cidr]
  }
  # Hosted websites (+ Let's Encrypt)
  ingress {
    description = "HTTP"
    from_port   = 80
    to_port     = 80
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
  ingress {
    description = "HTTPS"
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  dynamic "ingress" {
    for_each = var.enable_dns ? ["tcp", "udp"] : []
    content {
      description = "DNS"
      from_port   = 53
      to_port     = 53
      protocol    = ingress.value
      cidr_blocks = ["0.0.0.0/0"]
    }
  }
  dynamic "ingress" {
    for_each = var.enable_mail ? [25, 110, 143, 465, 587, 993, 995] : []
    content {
      description = "Mail ${ingress.value}"
      from_port   = ingress.value
      to_port     = ingress.value
      protocol    = "tcp"
      cidr_blocks = ["0.0.0.0/0"]
    }
  }
  dynamic "ingress" {
    for_each = var.enable_ftp ? [1] : []
    content {
      description = "FTP"
      from_port   = 21
      to_port     = 21
      protocol    = "tcp"
      cidr_blocks = ["0.0.0.0/0"]
    }
  }
  dynamic "ingress" {
    for_each = var.enable_ftp ? [1] : []
    content {
      description = "FTP passive"
      from_port   = 30000
      to_port     = 30100
      protocol    = "tcp"
      cidr_blocks = ["0.0.0.0/0"]
    }
  }

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = { Name = "${var.name}-sg" }
}

resource "aws_instance" "nexacore" {
  ami                    = data.aws_ssm_parameter.ubuntu.value
  instance_type          = var.instance_type
  key_name               = aws_key_pair.nexacore.key_name
  vpc_security_group_ids = [aws_security_group.nexacore.id]

  root_block_device {
    volume_size = var.disk_gb
    volume_type = "gp3"
  }

  tags = { Name = var.name }
}

resource "aws_eip" "nexacore" {
  instance = aws_instance.nexacore.id
  domain   = "vpc"
  tags     = { Name = "${var.name}-eip" }
}
