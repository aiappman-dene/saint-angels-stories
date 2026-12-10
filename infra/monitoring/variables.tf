variable "project_id" {
  description = "Google Cloud project ID for Saint Angels Stories."
  type        = string
  default     = "saint-angels-stories"
}

variable "access_token" {
  description = "Optional short-lived Google OAuth access token used only for this apply. Do not store it in files or state-backed variable files."
  type        = string
  sensitive   = true
  default     = null
}

variable "project_number" {
  description = "Numeric Google Cloud project number used by billing budget filters."
  type        = string
}

variable "region" {
  description = "Cloud Run region."
  type        = string
  default     = "europe-west2"
}

variable "cloud_run_service" {
  description = "Cloud Run API service name."
  type        = string
  default     = "saint-angels-stories-api"
}

variable "api_host" {
  description = "Public API hostname without scheme, for example saint-angels-stories-api-xxxx.a.run.app."
  type        = string
}

variable "environment" {
  description = "Environment label used on monitoring resources."
  type        = string
  default     = "production"
}

variable "notification_channels" {
  description = "Existing Google Cloud Monitoring notification channel resource names."
  type        = list(string)
  default     = []
}

variable "notification_emails" {
  description = "Email addresses for Terraform-managed Monitoring notification channels. Each recipient must verify the channel with Google."
  type        = list(string)
  default     = []
}

variable "billing_account_id" {
  description = "Billing account ID in the form 000000-000000-000000."
  type        = string
  sensitive   = true
}

variable "monthly_budget_gbp" {
  description = "Monthly budget amount in GBP."
  type        = number
  default     = 50
}
