output "alert_policy_ids" {
  description = "Created alert policy IDs."
  value = {
    health_uptime         = google_monitoring_alert_policy.health_uptime.id
    readiness_uptime      = google_monitoring_alert_policy.readiness_uptime.id
    cloud_run_5xx         = google_monitoring_alert_policy.cloud_run_5xx.id
    cloud_run_latency     = google_monitoring_alert_policy.cloud_run_latency.id
    cloud_run_memory      = google_monitoring_alert_policy.cloud_run_memory.id
    story_job_failures    = google_monitoring_alert_policy.story_job_failures.id
    quality_gate_failures = google_monitoring_alert_policy.quality_gate_failures.id
    refund_spike          = google_monitoring_alert_policy.refund_spike.id
    readiness_failures    = google_monitoring_alert_policy.readiness_failures.id
  }
}

output "uptime_check_ids" {
  description = "Created uptime check IDs."
  value = {
    health = google_monitoring_uptime_check_config.api_health.uptime_check_id
    ready  = google_monitoring_uptime_check_config.api_ready.uptime_check_id
  }
}

output "budget_name" {
  description = "Created Google Cloud billing budget resource name."
  value       = google_billing_budget.monthly.name
}
