import { jest } from '@jest/globals';
import { ConflictException } from '@nestjs/common';
import { EmergencyService } from '../../src/modules/emergency/emergency.service';
import type { PrismaService } from '../../src/database/prisma.service';
import type { FieldCryptoService } from '../../src/security/field-crypto.service';

describe('EmergencyService', () => {
  const userId = '0192f2a0-7d2a-7c11-9d5a-123456789ab1';
  const contactId = '0192f2a0-7d2a-7c11-9d5a-123456789ae1';

  it('rechaza el sexto contacto de emergencia', async () => {
    const tx = {
      emergencyContact: { count: jest.fn().mockResolvedValue(5), create: jest.fn(), updateMany: jest.fn() },
      $executeRaw: jest.fn(),
    };
    const prisma = {
      emergencyContact: { findUnique: jest.fn().mockResolvedValue(null) },
      $transaction: jest.fn((callback: (transaction: typeof tx) => unknown) => callback(tx)),
    } as unknown as PrismaService;
    const crypto = {
      encrypt: jest.fn().mockResolvedValue({ ciphertext: Buffer.from('cipher'), nonce: Buffer.alloc(12), tag: Buffer.alloc(16), encryptedDek: Buffer.from('dek'), keyVersion: 'local-v1', aadVersion: 2 }),
      blindIndex: jest.fn().mockResolvedValue({ digest: Buffer.alloc(32), keyVersion: 'hmac-v1' }),
    } as unknown as FieldCryptoService;
    const service = new EmergencyService(prisma, crypto);

    await expect(service.createContact(userId, {
      id: contactId, name: 'Contacto seis', phone_e164: '+50588880000',
    })).rejects.toBeInstanceOf(ConflictException);
    expect(tx.emergencyContact.create).not.toHaveBeenCalled();
  });

  it('lista los contactos propios y descifra el teléfono solo para su propietario', async () => {
    const createdAt = new Date('2026-12-20T10:00:00.000Z');
    const updatedAt = new Date('2026-12-21T10:00:00.000Z');
    const encryptedPhone = {
      phoneCiphertext: Buffer.from('cipher'),
      phoneNonce: Buffer.alloc(12),
      phoneTag: Buffer.alloc(16),
      phoneEncryptedDek: Buffer.from('dek'),
      phoneKeyVersion: 'local-v1',
      phoneAadVersion: 2,
    };
    const prisma = {
      emergencyContact: {
        findMany: jest.fn().mockResolvedValue([{
          id: contactId,
          userId,
          name: 'Ana Pérez',
          relationshipLabel: 'Familiar',
          isPrimary: true,
          ...encryptedPhone,
          createdAt,
          updatedAt,
          deletedAt: null,
          syncVersion: 12n,
        }]),
      },
    } as unknown as PrismaService;
    const crypto = {
      decrypt: jest.fn().mockResolvedValue('+50588881234'),
    } as unknown as FieldCryptoService;
    const service = new EmergencyService(prisma, crypto);

    const result = await service.listContacts(userId);

    expect(prisma.emergencyContact.findMany).toHaveBeenCalledWith({
      where: { userId, deletedAt: null },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    expect(crypto.decrypt).toHaveBeenCalledWith({
      ciphertext: encryptedPhone.phoneCiphertext,
      nonce: encryptedPhone.phoneNonce,
      tag: encryptedPhone.phoneTag,
      encryptedDek: encryptedPhone.phoneEncryptedDek,
      keyVersion: encryptedPhone.phoneKeyVersion,
      aadVersion: 2,
    }, 'emergency_contacts.phone', { userId, recordId: contactId });
    expect(result).toEqual([{
      id: contactId,
      name: 'Ana Pérez',
      relationship_label: 'Familiar',
      phone_e164: '+50588881234',
      is_primary: true,
      created_at: createdAt,
      updated_at: updatedAt,
      deleted_at: null,
      sync_version: '12',
    }]);
  });
});
