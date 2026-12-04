terraform {
  required_version = ">= 1.10.0"
  required_providers {
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "= 5.29.0"
    }
  }
  backend "s3" {
    bucket                      = "alextools-tofu-state"
    key                         = "production/terraform.tfstate"
    region                      = "auto"
    use_lockfile                = true
    skip_credentials_validation = true
    skip_region_validation      = true
    skip_requesting_account_id  = true
    skip_metadata_api_check     = true
    skip_s3_checksum            = true
    use_path_style              = true
  }
}

variable "account_id" {
  type = string
}

variable "zone_id" {
  description = "Cloudflare zone ID for the production hostname alextools.io."
  type        = string
  default     = "64b3f52d21d126f52700577f158c45b8"
}

resource "cloudflare_r2_bucket" "state" {
  account_id = var.account_id
  name       = "alextools-tofu-state"
  lifecycle {
    prevent_destroy = true
  }
}

variable "fetch_secrets" {
  description = "Fetch Google sign-in secrets: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, SESSION_SECRET, ALLOWED_EMAIL."
  type = object({
    GOOGLE_CLIENT_ID     = string
    GOOGLE_CLIENT_SECRET = string
    SESSION_SECRET       = string
    ALLOWED_EMAIL        = string
  })
  sensitive = true
}

locals {
  config = jsondecode(file("${path.module}/../wrangler.json"))
}

resource "cloudflare_workers_script" "app" {
  account_id          = var.account_id
  script_name         = local.config.name
  main_module         = "index.js"
  content_file        = "${path.module}/../${local.config.main}"
  content_sha256      = filesha256("${path.module}/../${local.config.main}")
  compatibility_date  = local.config.compatibility_date
  compatibility_flags = local.config.compatibility_flags
  bindings = concat(
    [{ name = local.config.assets.binding, type = "assets" }],
    [for name in ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "SESSION_SECRET", "ALLOWED_EMAIL"] :
    { name = name, type = "secret_text", text = var.fetch_secrets[name] }],
  )
  assets = {
    directory = "${path.module}/../dist"
    config    = { html_handling = local.config.assets.html_handling }
  }
}

resource "cloudflare_workers_script_subdomain" "staging_url" {
  account_id  = var.account_id
  script_name = cloudflare_workers_script.app.script_name
  enabled     = true
}

resource "cloudflare_workers_custom_domain" "production" {
  count      = var.zone_id == null ? 0 : 1
  account_id = var.account_id
  zone_id    = var.zone_id
  hostname   = "alextools.io"
  service    = cloudflare_workers_script.app.script_name
}
