import { DoBootstrap, Injector, NgModule } from '@angular/core';
import { RestApiApplicationNodeComponent } from './components/REST-API-application-node/REST-API-application-node.component';
import { RestApiProgramNodeComponent } from './components/REST-API-program-node/REST-API-program-node.component';
import { CommandFieldsDialogComponent } from './components/REST-API-program-node/command-fields-dialog/command-fields-dialog.component';
import { COMMAND_FIELDS_DIALOG_TAG } from './components/REST-API-program-node/command-fields-dialog/command-fields-dialog.model';
import { CustomRequestDialogComponent } from './components/REST-API-program-node/custom-request-dialog/custom-request-dialog.component';
import { CUSTOM_REQUEST_DIALOG_TAG } from './components/REST-API-program-node/custom-request-dialog/custom-request-dialog.model';
import { RestApiSidebarComponent } from './components/REST-API-sidebar/REST-API-sidebar.component';

import { UIAngularComponentsModule } from '@universal-robots/ui-angular-components';
import { BrowserModule } from '@angular/platform-browser';
import { createCustomElement } from '@angular/elements';
import { HttpBackend, HttpClientModule } from '@angular/common/http';
import { TranslateLoader, TranslateModule } from '@ngx-translate/core';
import {MultiTranslateHttpLoader} from 'ngx-translate-multi-http-loader';
import { PATH } from '../generated/contribution-constants';
import {BrowserAnimationsModule} from "@angular/platform-browser/animations";

export const httpLoaderFactory = (http: HttpBackend) =>
    new MultiTranslateHttpLoader(http, [
      { prefix: PATH + '/assets/i18n/', suffix: '.json' },
      { prefix: './ui/assets/i18n/', suffix: '.json' },
    ]);

@NgModule({

  declarations: [
      RestApiApplicationNodeComponent,
      RestApiProgramNodeComponent,
      CustomRequestDialogComponent,
      CommandFieldsDialogComponent,
      RestApiSidebarComponent
],
    imports: [
      BrowserModule,
      BrowserAnimationsModule,
      UIAngularComponentsModule,
      HttpClientModule,
      TranslateModule.forRoot({
        loader: { provide: TranslateLoader, useFactory: httpLoaderFactory, deps: [HttpBackend] },
        useDefaultLang: false,
      })
    ],
    providers: [],
})

export class AppModule implements DoBootstrap {
  constructor(private injector: Injector) {
  }

  ngDoBootstrap() {
    const restapiapplicationnodeComponent = createCustomElement(RestApiApplicationNodeComponent, {injector: this.injector});
    customElements.define('com-universal-robots-rest-api-connector-rest-api-application-node', restapiapplicationnodeComponent);
    const restapiprogramnodeComponent = createCustomElement(RestApiProgramNodeComponent, {injector: this.injector});
    customElements.define('com-universal-robots-rest-api-connector-rest-api-program-node', restapiprogramnodeComponent);
    const customRequestDialogComponent = createCustomElement(CustomRequestDialogComponent, {injector: this.injector});
    customElements.define(CUSTOM_REQUEST_DIALOG_TAG, customRequestDialogComponent);
    const commandFieldsDialogComponent = createCustomElement(CommandFieldsDialogComponent, {injector: this.injector});
    customElements.define(COMMAND_FIELDS_DIALOG_TAG, commandFieldsDialogComponent);
    const restapisidebarComponent = createCustomElement(RestApiSidebarComponent, {injector: this.injector});
    customElements.define('com-universal-robots-rest-api-connector-rest-api-sidebar', restapisidebarComponent);
  }

  // This function is never called, because we don't want to actually use the workers, just tell webpack about them
  registerWorkersWithWebPack() {
    new Worker(new URL('./components/REST-API-application-node/REST-API-application-node.behavior.worker.ts'
        /* webpackChunkName: "REST-API-application-node.worker" */, import.meta.url), {
      name: 'REST-API-application-node',
      type: 'module'
    });new Worker(new URL('./components/REST-API-program-node/REST-API-program-node.behavior.worker.ts'
        /* webpackChunkName: "REST-API-program-node.worker" */, import.meta.url), {
      name: 'REST-API-program-node',
      type: 'module'
    });new Worker(new URL('./components/REST-API-sidebar/REST-API-sidebar.behavior.worker.ts'
        /* webpackChunkName: "REST-API-sidebar.worker" */, import.meta.url), {
      name: 'REST-API-sidebar',
      type: 'module'
    });
  }
}

