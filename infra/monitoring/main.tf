terraform {
  required_version = ">= 1.6.0"

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 6.0"
    }
  }
}

provider "google" {
  project               = var.project_id
  region                = var.region
  access_token          = var.access_token
  user_project_override = true
}

locals {
  service_filter = join(" AND ", [
    "resource.type=\"cloud_run_revision\"",
    "resource.labels.service_name=\"${var.cloud_run_service}\"",
    "resource.labels.location=\"${var.region}\"",
  ])

  common_labels = {
    app         = "saint-angels-stories"
    environment = var.environment
    managed_by  = "terraform"
  }

  effective_notification_channels = concat(
    var.notification_channels,
    [for channel in google_monitoring_notification_channel.email : channel.name]
  )
}

resource "google_monitoring_notification_channel" "email" {
  for_each     = toset(var.notification_emails)
  display_name = "Saint Angels Stories - ${each.value}"
  type         = "email"
  enabled      = true

  labels = {
    email_address = each.value
  }
}

resource "google_logging_metric" "story_job_failures" {
  name        = "saint_angels_story_job_failures"
  description = "Story jobs that ended in a failed state."
  filter      = "${local.service_filter} AND textPayload=~\"\\[JOBS\\] failed job=\""

  metric_descriptor {
    metric_kind = "DELTA"
    value_type  = "INT64"
    unit        = "1"
    labels {
      key         = "service"
      value_type  = "STRING"
      description = "Cloud Run service name."
    }
  }

  label_extractors = {
    service = "EXTRACT(resource.labels.service_name)"
  }
}

resource "google_logging_metric" "quality_gate_failures" {
  name        = "saint_angels_quality_gate_failures"
  description = "Stories rejected after the quality gate exhausted its attempts."
  filter      = "${local.service_filter} AND textPayload=~\"\\[QUALITY_GATE_FAILED\\]\""

  metric_descriptor {
    metric_kind = "DELTA"
    value_type  = "INT64"
    unit        = "1"
  }
}

resource "google_logging_metric" "story_refunds" {
  name        = "saint_angels_story_refunds"
  description = "Story-credit refund events."
  filter      = "${local.service_filter} AND textPayload=~\"\\[REFUND\\]\""

  metric_descriptor {
    metric_kind = "DELTA"
    value_type  = "INT64"
    unit        = "1"
  }
}

resource "google_logging_metric" "ready_failures" {
  name        = "saint_angels_readiness_failures"
  description = "Readiness dependency checks that failed."
  filter      = "${local.service_filter} AND textPayload=~\"\\[READY\\] dependency check failed\""

  metric_descriptor {
    metric_kind = "DELTA"
    value_type  = "INT64"
    unit        = "1"
  }
}

resource "google_monitoring_uptime_check_config" "api_health" {
  display_name = "Saint Angels Stories API health"
  timeout      = "10s"
  period       = "60s"

  http_check {
    path         = "/health"
    port         = 443
    use_ssl      = true
    validate_ssl = true
  }

  monitored_resource {
    type   = "uptime_url"
    labels = { host = var.api_host }
  }
}

resource "google_monitoring_uptime_check_config" "api_ready" {
  display_name = "Saint Angels Stories API readiness"
  timeout      = "10s"
  period       = "60s"

  http_check {
    path         = "/ready"
    port         = 443
    use_ssl      = true
    validate_ssl = true
  }

  monitored_resource {
    type   = "uptime_url"
    labels = { host = var.api_host }
  }
}

resource "google_monitoring_alert_policy" "health_uptime" {
  display_name          = "Saint Angels Stories - API uptime below 99.5%"
  combiner              = "OR"
  notification_channels = local.effective_notification_channels

  # Notify immediately when an incident opens, suppress closure-email noise,
  # and remind at most weekly while a serious incident remains open.
  alert_strategy {
    notification_prompts = ["OPENED"]
    notification_channel_strategy {
      notification_channel_names = local.effective_notification_channels
      renotify_interval          = "604800s"
    }
  }
  user_labels = local.common_labels

  conditions {
    display_name = "Health check failure"
    condition_threshold {
      filter          = "metric.type=\"monitoring.googleapis.com/uptime_check/check_passed\" AND resource.type=\"uptime_url\" AND metric.labels.check_id=\"${google_monitoring_uptime_check_config.api_health.uptime_check_id}\""
      comparison      = "COMPARISON_LT"
      threshold_value = 1
      duration        = "120s"
      aggregations {
        alignment_period   = "60s"
        per_series_aligner = "ALIGN_FRACTION_TRUE"
      }
    }
  }

  documentation {
    content   = "Check Cloud Run revision health, recent deploys and Cloud Logging. Runbook: verify /health, /ready, Firestore connectivity and the latest revision."
    mime_type = "text/markdown"
  }
}

resource "google_monitoring_alert_policy" "readiness_uptime" {
  display_name          = "Saint Angels Stories - readiness failure"
  combiner              = "OR"
  notification_channels = local.effective_notification_channels

  # Notify immediately when an incident opens, suppress closure-email noise,
  # and remind at most weekly while a serious incident remains open.
  alert_strategy {
    notification_prompts = ["OPENED"]
    notification_channel_strategy {
      notification_channel_names = local.effective_notification_channels
      renotify_interval          = "604800s"
    }
  }
  user_labels = local.common_labels

  conditions {
    display_name = "Readiness check failure"
    condition_threshold {
      filter          = "metric.type=\"monitoring.googleapis.com/uptime_check/check_passed\" AND resource.type=\"uptime_url\" AND metric.labels.check_id=\"${google_monitoring_uptime_check_config.api_ready.uptime_check_id}\""
      comparison      = "COMPARISON_LT"
      threshold_value = 1
      duration        = "120s"
      aggregations {
        alignment_period   = "60s"
        per_series_aligner = "ALIGN_FRACTION_TRUE"
      }
    }
  }

  documentation {
    content   = "The API is reachable but a production dependency is not ready. Check Firebase Admin ADC, Firestore and Gemini configuration."
    mime_type = "text/markdown"
  }
}

resource "google_monitoring_alert_policy" "cloud_run_5xx" {
  display_name          = "Saint Angels Stories - Cloud Run 5xx errors"
  combiner              = "OR"
  notification_channels = local.effective_notification_channels

  # Notify immediately when an incident opens, suppress closure-email noise,
  # and remind at most weekly while a serious incident remains open.
  alert_strategy {
    notification_prompts = ["OPENED"]
    notification_channel_strategy {
      notification_channel_names = local.effective_notification_channels
      renotify_interval          = "604800s"
    }
  }
  user_labels = local.common_labels

  conditions {
    display_name = "At least 5 server errors in 5 minutes"
    condition_threshold {
      filter          = "metric.type=\"run.googleapis.com/request_count\" AND resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"${var.cloud_run_service}\" AND metric.labels.response_code_class=\"5xx\""
      comparison      = "COMPARISON_GT"
      threshold_value = 5
      duration        = "300s"
      aggregations {
        alignment_period     = "300s"
        per_series_aligner   = "ALIGN_SUM"
        cross_series_reducer = "REDUCE_SUM"
      }
    }
  }

  documentation {
    content   = "Cloud Run is returning server errors. Inspect structured logs by request_id/job_id and check the current revision."
    mime_type = "text/markdown"
  }
}

resource "google_monitoring_alert_policy" "cloud_run_latency" {
  display_name          = "Saint Angels Stories - Cloud Run p95 latency above 8 seconds"
  combiner              = "OR"
  notification_channels = local.effective_notification_channels

  # Notify immediately when an incident opens, suppress closure-email noise,
  # and remind at most weekly while a serious incident remains open.
  alert_strategy {
    notification_prompts = ["OPENED"]
    notification_channel_strategy {
      notification_channel_names = local.effective_notification_channels
      renotify_interval          = "604800s"
    }
  }
  user_labels = local.common_labels

  conditions {
    display_name = "p95 request latency above 8 seconds"
    condition_threshold {
      filter          = "metric.type=\"run.googleapis.com/request_latencies\" AND resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"${var.cloud_run_service}\""
      comparison      = "COMPARISON_GT"
      threshold_value = 8000
      duration        = "300s"
      aggregations {
        alignment_period     = "300s"
        per_series_aligner   = "ALIGN_PERCENTILE_95"
        cross_series_reducer = "REDUCE_MAX"
      }
    }
  }

  documentation {
    content   = "Cloud Run p95 latency is above the user-facing target. Check cold starts, Gemini calls, Firestore latency and concurrency."
    mime_type = "text/markdown"
  }
}

resource "google_monitoring_alert_policy" "cloud_run_memory" {
  display_name          = "Saint Angels Stories - Cloud Run memory above 80%"
  combiner              = "OR"
  notification_channels = local.effective_notification_channels

  # Notify immediately when an incident opens, suppress closure-email noise,
  # and remind at most weekly while a serious incident remains open.
  alert_strategy {
    notification_prompts = ["OPENED"]
    notification_channel_strategy {
      notification_channel_names = local.effective_notification_channels
      renotify_interval          = "604800s"
    }
  }
  user_labels = local.common_labels

  conditions {
    display_name = "Instance memory utilization above 80%"
    condition_threshold {
      filter          = "metric.type=\"run.googleapis.com/container/memory/utilizations\" AND resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"${var.cloud_run_service}\""
      comparison      = "COMPARISON_GT"
      threshold_value = 0.8
      duration        = "600s"
      aggregations {
        alignment_period     = "60s"
        per_series_aligner   = "ALIGN_PERCENTILE_95"
        cross_series_reducer = "REDUCE_MAX"
      }
    }
  }

  documentation {
    content   = "Cloud Run memory is approaching the configured limit. Inspect heap growth, concurrent jobs and story payload sizes."
    mime_type = "text/markdown"
  }
}

resource "google_monitoring_alert_policy" "story_job_failures" {
  display_name          = "Saint Angels Stories - story job failures"
  combiner              = "OR"
  notification_channels = local.effective_notification_channels

  # Notify immediately when an incident opens, suppress closure-email noise,
  # and remind at most weekly while a serious incident remains open.
  alert_strategy {
    notification_prompts = ["OPENED"]
    notification_channel_strategy {
      notification_channel_names = local.effective_notification_channels
      renotify_interval          = "604800s"
    }
  }
  user_labels = local.common_labels

  conditions {
    display_name = "At least 3 failed story jobs in 5 minutes"
    condition_threshold {
      filter          = "metric.type=\"logging.googleapis.com/user/${google_logging_metric.story_job_failures.name}\" AND resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"${var.cloud_run_service}\" AND resource.labels.location=\"${var.region}\""
      comparison      = "COMPARISON_GT"
      threshold_value = 3
      duration        = "300s"
      aggregations {
        alignment_period     = "300s"
        per_series_aligner   = "ALIGN_SUM"
        cross_series_reducer = "REDUCE_SUM"
      }
    }
  }

  documentation {
    content   = "Story jobs are failing. Check Gemini availability, quality-gate results, Firestore jobs and refund ledger entries."
    mime_type = "text/markdown"
  }
}

resource "google_monitoring_alert_policy" "quality_gate_failures" {
  display_name          = "Saint Angels Stories - quality gate failures"
  combiner              = "OR"
  notification_channels = local.effective_notification_channels

  # Notify immediately when an incident opens, suppress closure-email noise,
  # and remind at most weekly while a serious incident remains open.
  alert_strategy {
    notification_prompts = ["OPENED"]
    notification_channel_strategy {
      notification_channel_names = local.effective_notification_channels
      renotify_interval          = "604800s"
    }
  }
  user_labels = local.common_labels

  conditions {
    display_name = "At least 2 quality gate failures in 10 minutes"
    condition_threshold {
      filter          = "metric.type=\"logging.googleapis.com/user/${google_logging_metric.quality_gate_failures.name}\" AND resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"${var.cloud_run_service}\" AND resource.labels.location=\"${var.region}\""
      comparison      = "COMPARISON_GT"
      threshold_value = 2
      duration        = "600s"
      aggregations {
        alignment_period     = "600s"
        per_series_aligner   = "ALIGN_SUM"
        cross_series_reducer = "REDUCE_SUM"
      }
    }
  }

  documentation {
    content   = "Quality-gate failures have increased. Inspect story inputs, model output length, safety checks and retry feedback."
    mime_type = "text/markdown"
  }
}

resource "google_monitoring_alert_policy" "refund_spike" {
  display_name          = "Saint Angels Stories - story refund spike"
  combiner              = "OR"
  notification_channels = local.effective_notification_channels

  # Notify immediately when an incident opens, suppress closure-email noise,
  # and remind at most weekly while a serious incident remains open.
  alert_strategy {
    notification_prompts = ["OPENED"]
    notification_channel_strategy {
      notification_channel_names = local.effective_notification_channels
      renotify_interval          = "604800s"
    }
  }
  user_labels = local.common_labels

  conditions {
    display_name = "At least 3 refunds in 10 minutes"
    condition_threshold {
      filter          = "metric.type=\"logging.googleapis.com/user/${google_logging_metric.story_refunds.name}\" AND resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"${var.cloud_run_service}\" AND resource.labels.location=\"${var.region}\""
      comparison      = "COMPARISON_GT"
      threshold_value = 3
      duration        = "600s"
      aggregations {
        alignment_period     = "600s"
        per_series_aligner   = "ALIGN_SUM"
        cross_series_reducer = "REDUCE_SUM"
      }
    }
  }

  documentation {
    content   = "Refunds are spiking. Check Gemini/provider errors, job leases, Firestore transactions and duplicate requests before changing limits."
    mime_type = "text/markdown"
  }
}

resource "google_monitoring_alert_policy" "readiness_failures" {
  display_name          = "Saint Angels Stories - readiness dependency failures"
  combiner              = "OR"
  notification_channels = local.effective_notification_channels

  # Notify immediately when an incident opens, suppress closure-email noise,
  # and remind at most weekly while a serious incident remains open.
  alert_strategy {
    notification_prompts = ["OPENED"]
    notification_channel_strategy {
      notification_channel_names = local.effective_notification_channels
      renotify_interval          = "604800s"
    }
  }
  user_labels = local.common_labels

  conditions {
    display_name = "Readiness failures in 5 minutes"
    condition_threshold {
      filter          = "metric.type=\"logging.googleapis.com/user/${google_logging_metric.ready_failures.name}\" AND resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"${var.cloud_run_service}\" AND resource.labels.location=\"${var.region}\""
      comparison      = "COMPARISON_GT"
      threshold_value = 0
      duration        = "300s"
      aggregations {
        alignment_period     = "300s"
        per_series_aligner   = "ALIGN_SUM"
        cross_series_reducer = "REDUCE_SUM"
      }
    }
  }

  documentation {
    content   = "The service reported a dependency readiness failure. Check Firestore ADC, project configuration and Gemini secrets."
    mime_type = "text/markdown"
  }
}

resource "google_billing_budget" "monthly" {
  billing_account = var.billing_account_id
  display_name    = "Saint Angels Stories monthly budget"

  lifecycle {
    ignore_changes = [billing_account]
  }

  budget_filter {
    projects = ["projects/${var.project_number}"]
  }

  amount {
    specified_amount {
      currency_code = "GBP"
      units         = var.monthly_budget_gbp
    }
  }

  threshold_rules { threshold_percent = 0.5 }
  threshold_rules { threshold_percent = 0.8 }
  threshold_rules { threshold_percent = 1.0 }

  all_updates_rule {
    monitoring_notification_channels = local.effective_notification_channels
  }
}
