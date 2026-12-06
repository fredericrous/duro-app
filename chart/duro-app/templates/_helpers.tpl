{{/*
Expand the name of the chart.
*/}}
{{- define "duro-app.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
Create a default fully qualified app name.
*/}}
{{- define "duro-app.fullname" -}}
{{- if .Values.fullnameOverride }}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- $name := default .Chart.Name .Values.nameOverride }}
{{- if contains $name .Release.Name }}
{{- .Release.Name | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- end }}
{{- end }}

{{/*
Create chart name and version as used by the chart label.
*/}}
{{- define "duro-app.chart" -}}
{{- printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
Common labels
*/}}
{{- define "duro-app.labels" -}}
helm.sh/chart: {{ include "duro-app.chart" . }}
{{ include "duro-app.selectorLabels" . }}
{{- if .Chart.AppVersion }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
{{- end }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end }}

{{/*
Selector labels
*/}}
{{- define "duro-app.selectorLabels" -}}
app.kubernetes.io/name: {{ include "duro-app.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}

{{/*
Create the name of the service account to use
*/}}
{{- define "duro-app.serviceAccountName" -}}
{{- if .Values.serviceAccount.create }}
{{- default (include "duro-app.fullname" .) .Values.serviceAccount.name }}
{{- else }}
{{- default "default" .Values.serviceAccount.name }}
{{- end }}
{{- end }}

{{/*
Init container that builds the CA bundle when internalCA.extra is set.
*/}}
{{- define "duro-app.caInit" -}}
{{- if and .Values.internalCA.enabled .Values.internalCA.extra }}
initContainers:
  - name: ca-bundle
    image: "{{ .Values.image.repository }}:{{ .Values.image.tag | default .Chart.AppVersion }}"
    imagePullPolicy: {{ .Values.image.pullPolicy }}
    command: ["sh", "-c", "set -e; for f in /ca-src/*.crt; do cat \"$f\"; echo; done > /certs/ca.crt"]
    securityContext:
      {{- toYaml .Values.securityContext | nindent 6 }}
    volumeMounts:
      - name: ca-src
        mountPath: /ca-src
        readOnly: true
      - name: internal-ca
        mountPath: /certs
{{- end }}
{{- end }}

{{/*
Volumes for the internal CA: the secret itself, or sources + emptyDir bundle.
*/}}
{{- define "duro-app.caVolumes" -}}
{{- if .Values.internalCA.enabled }}
{{- if .Values.internalCA.extra }}
- name: ca-src
  projected:
    sources:
      - secret:
          name: {{ .Values.internalCA.secretName }}
          items:
            - key: {{ .Values.internalCA.key | default "ca.crt" }}
              path: 0-internal.crt
      {{- range $i, $e := .Values.internalCA.extra }}
      - secret:
          name: {{ $e.secretName }}
          items:
            - key: {{ $e.key | default "ca.crt" }}
              path: {{ add $i 1 }}-extra.crt
      {{- end }}
- name: internal-ca
  emptyDir:
    medium: Memory
    sizeLimit: 1Mi
{{- else }}
- name: internal-ca
  secret:
    secretName: {{ .Values.internalCA.secretName }}
    items:
      - key: {{ .Values.internalCA.key | default "ca.crt" }}
        path: ca.crt
    optional: true
{{- end }}
{{- end }}
{{- end }}
