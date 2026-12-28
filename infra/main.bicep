// The app's container app, in its own resource group, on the shared Container Apps
// environment. The environment, registry and identity come from the shared-infrastructure
// repository: read them with
//   az deployment group show --resource-group rg-shared-dev --name app-simple-ontology --query properties.outputs

@description('Short environment name, for example dev.')
param environmentName string = 'dev'

param location string = resourceGroup().location

@description('containerAppsEnvironmentId from the shared deployment.')
param containerAppsEnvironmentId string

@description('containerRegistryServer from the shared deployment, for example shareddevxxxxx.azurecr.io.')
param containerRegistryServer string

@description('identityId from the shared deployment. It can pull from the registry.')
param identityId string

@description('Full image reference, for example shareddevxxxxx.azurecr.io/simple-ontology:<commit>.')
param image string

@description('Custom domain, or empty for none. Its DNS needs a CNAME to the app and a TXT record asuid.<name> with the environment\'s verification ID.')
param customDomainName string = ''

@description('Name of a certificate in the shared environment that covers customDomainName.')
param certificateName string = ''

var appName = 'simple-ontology'

resource app 'Microsoft.App/containerApps@2024-03-01' = {
  name: '${appName}-${environmentName}'
  location: location
  // No powerSchedule tag: the editor needs no database, so it stays available and scales to zero when idle.
  tags: {
    application: appName
    environment: environmentName
    managedBy: 'github-actions'
  }
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${identityId}': {}
    }
  }
  properties: {
    environmentId: containerAppsEnvironmentId
    workloadProfileName: 'Consumption'
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: {
        external: true
        targetPort: 8080
        transport: 'auto'
        allowInsecure: false
        customDomains: empty(customDomainName) ? [] : [
          {
            name: customDomainName
            bindingType: 'SniEnabled'
            certificateId: '${containerAppsEnvironmentId}/certificates/${certificateName}'
          }
        ]
      }
      registries: [
        {
          server: containerRegistryServer
          identity: identityId
        }
      ]
    }
    template: {
      containers: [
        {
          name: 'web'
          image: image
          resources: {
            cpu: json('0.25')
            memory: '0.5Gi'
          }
          probes: [
            {
              type: 'Liveness'
              httpGet: {
                path: '/healthz'
                port: 8080
              }
              periodSeconds: 30
            }
            {
              type: 'Readiness'
              httpGet: {
                path: '/healthz'
                port: 8080
              }
              periodSeconds: 10
            }
          ]
        }
      ]
      scale: {
        minReplicas: 0
        maxReplicas: 2
        rules: [
          {
            name: 'http'
            http: {
              metadata: {
                concurrentRequests: '50'
              }
            }
          }
        ]
      }
    }
  }
}

output url string = 'https://${app.properties.configuration.ingress.fqdn}'
