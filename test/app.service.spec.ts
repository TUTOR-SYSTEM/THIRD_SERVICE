import { Test, TestingModule } from '@nestjs/testing';
import { AppService } from 'src/app.service';

describe('AppService', () => {
  let service: AppService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [AppService],
    }).compile();

    service = module.get<AppService>(AppService);
  });

  it('phải được khởi tạo', () => {
    expect(service).toBeDefined();
  });

  describe('getHello', () => {
    it('phải trả về "Hello World!"', () => {
      const result = service.getHello();
      expect(result).toBe('Hello World!');
    });

    it('phải trả về một chuỗi', () => {
      const result = service.getHello();
      expect(typeof result).toBe('string');
    });
  });
});
