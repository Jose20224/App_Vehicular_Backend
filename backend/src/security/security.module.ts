import { Global, Module } from '@nestjs/common';
import { AccountStorageCleanupService } from './account-storage-cleanup.service';
import { FieldCryptoService } from './field-crypto.service';
import { StorageCleanupOutboxService } from './storage-cleanup-outbox.service';

@Global()
@Module({
  providers: [FieldCryptoService, AccountStorageCleanupService, StorageCleanupOutboxService],
  exports: [FieldCryptoService, AccountStorageCleanupService, StorageCleanupOutboxService],
})
export class SecurityModule {}
