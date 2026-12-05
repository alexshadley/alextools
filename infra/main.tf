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

resource "cloudflare_d1_database" "fetch" {
  account_id = var.account_id
  name       = "alextools-fetch"
  lifecycle {
    prevent_destroy = true
  }
}

variable "fetch_secrets" {
  description = "Fetch Google sign-in secrets."
  type = object({
    GOOGLE_CLIENT_ID     = string
    GOOGLE_CLIENT_SECRET = string
    SESSION_SECRET       = string
    ALLOWED_EMAIL        = string
  })
  sensitive = true
}

variable "deepinfra_api_key" {
  description = "DeepInfra API key used by the Fetch Workflow."
  type        = string
  sensitive   = true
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
  files = { for filename in fileset("${path.module}/../worker", "*.js") : filename => {
    content_file = "${path.module}/../worker/${filename}"
    content_type = "application/javascript+module"
  } if filename != "index.js" && !endswith(filename, ".test.js") }
  bindings = concat(
    [{ name = local.config.assets.binding, type = "assets" }],
    [{ name = "DB", type = "d1", id = cloudflare_d1_database.fetch.id }],
    # Fetch's web tools: Web Search through AI Gateway, and Browser Run for reading pages.
    [{ name = local.config.ai.binding, type = "ai" }],
    [{ name = local.config.browser.binding, type = "browser" }],
    [for workflow in local.config.workflows :
    { name = workflow.binding, type = "workflow", workflow_name = workflow.name, script_name = local.config.name }],
    [for binding in local.config.durable_objects.bindings :
    { name = binding.name, type = "durable_object_namespace", class_name = binding.class_name }],
    [{ name = "DEEPINFRA_API_KEY", type = "secret_text", text = var.deepinfra_api_key }],
    [for name in ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "SESSION_SECRET", "ALLOWED_EMAIL"] :
    { name = name, type = "secret_text", text = var.fetch_secrets[name] }],
  )
  # Durable Object migrations are one-shot: Cloudflare rejects an upload whose old_tag doesn't match
  # the script's current tag. The "v1" migration in wrangler.json (creating FetchBrowser) has already
  # been applied to production, so no migration is sent. To add one, set it here temporarily with
  # old_tag = "v1", new_tag = "v2" and its steps, deploy once, then remove it again.
  # Workers Logs: persists console output and uncaught exceptions so they can be queried after the fact.
  observability = { enabled = local.config.observability.enabled }
  assets = {
    directory = "${path.module}/../dist"
    config    = { html_handling = local.config.assets.html_handling }
  }
}

# Uploading a script through the API does not create the Workflows its bindings name, as
# `wrangler deploy` would, so each Workflow in wrangler.json is managed here.
resource "cloudflare_workflow" "app" {
  for_each      = { for workflow in local.config.workflows : workflow.name => workflow }
  account_id    = var.account_id
  workflow_name = each.value.name
  class_name    = each.value.class_name
  script_name   = cloudflare_workers_script.app.script_name
}

# Runs the Worker's scheduled() handler, which starts due Fetch scheduled jobs.
resource "cloudflare_workers_cron_trigger" "app" {
  account_id  = var.account_id
  script_name = cloudflare_workers_script.app.script_name
  schedules   = [for cron in local.config.triggers.crons : { cron = cron }]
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

output "fetch_database_id" {
  description = "Copy this ID into wrangler.json for remote Wrangler migration commands."
  value       = cloudflare_d1_database.fetch.id
}
